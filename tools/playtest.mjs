/**
 * A playtest by two pretend people: justin and skyler, each in a browser of
 * their own, walking the caverns together.
 *
 * It checks what no unit test can: that two real browsers find each other,
 * hear each other, have their words written into the Mood, and watch a film
 * in step. And that the record's rules hold between real browsers: a guest
 * whose browser has been doctored to send sound isn't heard, a memo magenta
 * keeps but won't transcribe is uploaded once and posted without words, and
 * somebody whose words can't be written any more loses their microphone, for
 * everyone. It needs the stand-in magenta and the game running with the
 * gateway (docs/how-its-built.md, "Trying it on your own machine"), and
 * Playwright with its Chromium:
 *
 *   node tools/playtest.mjs [http://localhost:5210]
 *   ONLY=circle,record,guest node tools/playtest.mjs      # some parts: arrive, circle, record, guest, lantern, screen
 *
 * Each browser gets a pretend microphone: a buzz for two and a half seconds,
 * then three and a half of quiet, over and over. (Chromium has a pretend
 * microphone of its own, but it plays in bursts and gaps, which is nothing
 * like a person talking.)
 */
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
/** Playwright is installed for the whole machine here, not in this project. */
const { chromium } = require(process.env.PLAYWRIGHT ?? "/usr/local/lib/node_modules/playwright");

/** Where the game is, and where magenta is. They're the same address unless the game is under /magentoid/ (tools/front.mjs). */
const home = (process.argv[2] ?? "http://localhost:5210").replace(/\/$/, "");
const magenta = process.env.MAGENTA_AT ?? new URL(home).origin;
const shots = process.env.SHOTS ?? "/home/magent/playwright-output";
const only = process.env.ONLY?.split(",");
const wants = (part) => !only || only.includes(part);

/** Runs in each page before the game does: stands in for the microphone. */
function pretendMicrophone() {
  navigator.mediaDevices.getUserMedia = async () => {
    // How often the page has asked for the microphone, and (if the test sets it) a browser slow to answer, as one is while it asks its person.
    window.microphoneAsks = (window.microphoneAsks ?? 0) + 1;
    if (window.slowMicrophone) await new Promise((resolve) => setTimeout(resolve, window.slowMicrophone));
    const context = new AudioContext();
    const buzz = context.createOscillator();
    buzz.type = "sawtooth";
    buzz.frequency.value = 150;
    const loudness = context.createGain();
    loudness.gain.value = 0;
    const out = context.createMediaStreamDestination();
    buzz.connect(loudness).connect(out);
    buzz.start();
    const say = () => {
      loudness.gain.setValueAtTime(0.4, context.currentTime);
      loudness.gain.setValueAtTime(0, context.currentTime + 2.5);
    };
    say();
    setInterval(say, 6000);
    return out.stream;
  };
  // And for a screen to share: a little drawing that keeps changing. (A browser with no window has no screen.)
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 640;
    canvas.height = 360;
    const pen = canvas.getContext("2d");
    setInterval(() => {
      pen.fillStyle = `hsl(${(Date.now() / 20) % 360} 70% 40%)`;
      pen.fillRect(0, 0, 640, 360);
    }, 100);
    return canvas.captureStream(10);
  };
}

const results = [];
function check(what, passed, detail = "") {
  results.push(passed);
  console.log(`${passed ? "  ok  " : " FAIL "} ${what}${detail ? `  (${detail})` : ""}`);
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** Ask until there's an answer, or the time's up. By the clock, not by tries: some questions take seconds to ask. */
async function until(what, ask, seconds = 20) {
  const giveUp = Date.now() + seconds * 1000;
  do {
    const answer = await ask().catch(() => null);
    if (answer) return answer;
    await wait(250);
  } while (Date.now() < giveUp);
  return null;
}

const browser = await chromium.launch({
  // Set CHROMIUM to a Chromium of your own if Playwright's isn't the one it expects.
  executablePath: process.env.CHROMIUM || undefined,
  args: [
    "--use-fake-ui-for-media-stream",
    "--autoplay-policy=no-user-gesture-required",
    "--auto-select-desktop-capture-source=Entire screen",
    "--enable-unsafe-swiftshader",
  ],
});

/** Sign somebody in to the stand-in and walk them into a cavern. */
async function traveller(name, cavern) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
  const page = await context.newPage();
  await page.addInitScript(pretendMicrophone);
  page.on("pageerror", (error) => console.log(`   [${name}] page error: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") console.log(`   [${name}] console: ${message.text().slice(0, 200)}`);
  });
  await page.goto(`${magenta}/standin/signin/${name}`, { waitUntil: "commit" }).catch(() => undefined);
  await page.goto(`${home}/#${cavern}`);
  await page.click("#walkIn");
  await page.waitForFunction(() => window.magentoid?.here()?.welcome, null, { timeout: 15_000 });
  return page;
}
const welcomeOf = (page) => page.evaluate(() => window.magentoid.here().welcome);
const playersOf = (page) => page.evaluate(() => [...window.magentoid.link.state.players.values()].map((p) => ({ name: p.name, voice: p.voice, mic: p.mic, speaking: p.speaking, seat: p.seat })));
const saidIn = async (mood) => (await (await fetch(`${magenta}/api/moods/${mood}/turns/?limit=400`)).json()).turns;
/** A switch on the stand-in magenta: /standin/voice/spent, /standin/memos. */
const standin = async (path) => (await fetch(`${magenta}/standin/${path}`)).json();
/**
 * What one browser gets from another in the circle, and whether it plays it. Sound arriving isn't sound
 * played: the stream is listened to directly for the first, and the page's own player asked for the second.
 */
const hears = (page, peer = null) =>
  page.evaluate(async (wanted) => {
    const voices = window.magentoid.call.voices;
    const voice = wanted ? voices.get(wanted) : [...voices.values()][0];
    if (!voice?.srcObject) return null;
    const context = new AudioContext();
    const ear = context.createAnalyser();
    context.createMediaStreamSource(voice.srcObject).connect(ear);
    const wave = new Float32Array(ear.fftSize);
    let loudest = 0;
    for (let i = 0; i < 40; i++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      ear.getFloatTimeDomainData(wave);
      loudest = Math.max(loudest, ...wave.map(Math.abs));
    }
    await context.close();
    return { loudest, played: !voice.muted && !voice.paused };
  }, peer);
const barOf = (page) => page.locator("#callbar").innerText();
/** Go somewhere by the map: press M, press the row. */
async function travel(page, title) {
  await page.keyboard.press("m");
  await page.locator("#map tr", { hasText: title }).first().click();
  await page.waitForFunction((wanted) => window.magentoid.here()?.welcome.cavern.title === wanted, title, { timeout: 15_000 });
}

try {
  const justin = await traveller("justin", "magentoid");
  const skyler = await traveller("skyler", "magentoid");

  if (wants("arrive")) {
    console.log("\nWalking in");
    const welcome = await welcomeOf(justin);
    check("magenta's sign-in carries into the cavern", welcome.name === "justin" && welcome.known && welcome.onRecord, JSON.stringify({ name: welcome.name, known: welcome.known, onRecord: welcome.onRecord }));
    check("each sees the other", (await until("two", async () => (await playersOf(skyler)).length === 2)) === true);
    check("the Mood's talk is on the panel", (await justin.locator(".line").count()) >= 2, `${await justin.locator(".line").count()} lines`);
    await justin.screenshot({ path: `${shots}/play-arrive.png` });

    await justin.locator("#panel textarea").fill("Hello from under the ground.");
    await justin.keyboard.press("Enter");
    const heard = await until("line", async () => (await skyler.locator(".line", { hasText: "Hello from under the ground." }).count()) > 0, 15);
    check("what justin types in the cavern, skyler reads there", heard === true);
    check("…and it's in the Mood itself, as justin", (await saidIn("magentoid")).some((turn) => turn.sender === "justin" && turn.text === "Hello from under the ground."));
    await justin.locator("#panel textarea").blur();
  }

  if (wants("circle")) {
    console.log("\nThe circle");
    for (const page of [justin, skyler]) {
      await page.keyboard.press("v");
      await page.locator("#dialog button", { hasText: "Join" }).click();
    }
    const joined = await until("both in", async () => (await playersOf(justin)).every((p) => p.voice && p.mic));
    check("both are in the circle, with microphones", joined === true, JSON.stringify(await playersOf(justin)));
    check("the bar says it's on the record", /on the record in #magentoid/.test(await justin.locator("#callbar").innerText()), await justin.locator("#callbar").innerText());

    // Sound really arriving, not just a connection made: listen to what the other browser sends.
    const heardBySkyler = await until("sound", async () => { const heard = await hears(skyler); return heard?.loudest > 0.02 ? heard : null; }, 30);
    check("skyler's browser hears justin's microphone", heardBySkyler !== null);
    check("…and plays it, since the room says justin may speak", heardBySkyler?.played === true, JSON.stringify(heardBySkyler));
    check("a speaker's ring lights for the others", (await until("speaking", async () => (await playersOf(skyler)).some((p) => p.name === "justin" && p.speaking), 12)) === true);

    const memos = await until("memos", async () => {
      const turns = (await saidIn("magentoid")).filter((turn) => turn.text.startsWith("🎙 [voice memo"));
      return new Set(turns.map((turn) => turn.sender)).size === 2 ? turns : null;
    }, 40);
    check("what each said is written into the Mood under their own name", memos !== null, memos ? memos.map((turn) => `${turn.sender}: ${turn.text.split("]")[0]}]`).join(" | ") : "no memos from both");
    check("…and shows on the panel with a player for the recording", (await until("memo line", async () => (await justin.locator(".line .memo audio").count()) > 0, 15)) === true);
    await justin.screenshot({ path: `${shots}/play-circle.png` });

    await skyler.keyboard.press(" ");
    const before = (await saidIn("magentoid")).filter((turn) => turn.sender === "skyler").length;
    await wait(9000);
    const after = (await saidIn("magentoid")).filter((turn) => turn.sender === "skyler").length;
    check("muted, nothing more of skyler's is written", after - before <= 1, `${after - before} more while muted (one may have been on its way)`);
    await justin.keyboard.press("v");
    check("leaving the circle shows to the others", (await until("left", async () => (await playersOf(skyler)).some((p) => p.name === "justin" && !p.voice))) === true);
    await skyler.keyboard.press("v");
  }

  /** Join a cavern's circle, answering the question if it's asked (it's asked once). */
  async function join(page) {
    await page.keyboard.press("v");
    const asks = page.locator("#dialog button", { hasText: "Join" });
    if (await asks.count()) await asks.click();
    await until("in", async () => page.evaluate(() => window.magentoid.call.state.inCircle));
  }
  const leave = async (page) => {
    if (await page.evaluate(() => window.magentoid.call.state.inCircle)) await page.keyboard.press("v");
  };

  if (wants("record")) {
    console.log("\nThe record, when magenta says no");
    await join(justin);
    await join(skyler);

    // A second press of V while the browser's still asking about the microphone mustn't start a second scribe.
    await leave(skyler);
    const asksBefore = await skyler.evaluate(() => { window.slowMicrophone = 1200; return window.microphoneAsks; });
    await skyler.keyboard.press("v");
    await wait(300);
    await skyler.keyboard.press("v");
    await until("in", async () => skyler.evaluate(() => window.magentoid.call.state.inCircle));
    await wait(1500);
    const asked = await skyler.evaluate((before) => { window.slowMicrophone = 0; return window.microphoneAsks - before; }, asksBefore);
    check("pressing V twice while the browser's still asking joins once, with one microphone", asked === 1 && (await skyler.evaluate(() => window.magentoid.call.state.inCircle)), `the microphone was asked for ${asked} time${asked === 1 ? "" : "s"}`);
    const mine = async (who) => (await saidIn("magentoid")).filter((turn) => turn.sender === who && turn.text.startsWith("🎙"));

    // Voice's budget for the day, spent: magenta keeps each recording, won't transcribe it, and says where it is in its refusal.
    await standin("voice/spent");
    const wordless = await until("a memo without words", async () => (await mine("justin")).find((turn) => turn.text.includes("(not transcribed: voice has spent")) ?? null, 100);
    check("a memo magenta keeps but won't transcribe is posted without words, saying why", wordless !== null, wordless ? wordless.text.replace(/\n+/g, " ⏎ ").slice(0, 150) : "none arrived");
    // (The bar's note is whatever was told last, and a "slow down" may be told in between: wait for this one.)
    const told = await until("the bar", async () => { const bar = await barOf(justin); return /without its words/.test(bar) && /on the record in #magentoid/.test(bar) ? bar : null; }, 60);
    check("…and the bar says so, with the microphone still on and on the record", told !== null, (told ?? (await barOf(justin))).replace(/\n/g, " | "));
    // Long enough for a memo that was going to be uploaded again to have been (it used to be: every ten seconds).
    await wait(13_000);
    const uploads = {};
    for (const memo of (await standin("memos")).memos) uploads[memo.sha] = (uploads[memo.sha] ?? 0) + 1;
    const counts = Object.values(uploads);
    check("every recording was uploaded once and only once", counts.length > 0 && counts.every((count) => count === 1), `${counts.length} recordings, uploaded ${counts.join(",")} times`);
    await standin("voice/back");

    // Signed out of magenta in the middle of a call: nothing more of skyler's can be written.
    const skylerId = (await welcomeOf(skyler)).you;
    await skyler.evaluate(() => fetch("/standin/signout", { redirect: "manual" }));
    const off = await until("microphone off", async () => (/Your microphone is off/.test(await barOf(skyler)) ? barOf(skyler) : null), 100);
    check("signed out mid-call, skyler's microphone goes off, and skyler is told why", off !== null && /no longer signed in to magenta/.test(off) && /listening only/.test(off), (off ?? (await barOf(skyler))).replace(/\n/g, " | "));
    check("…the room makes skyler a listener for everyone", (await until("a listener", async () => (await playersOf(justin)).some((p) => p.name === "skyler" && p.voice && !p.mic))) === true, JSON.stringify(await playersOf(justin)));
    const fromSkyler = await until("silenced", async () => { const heard = await hears(justin, skylerId); return heard && !heard.played ? heard : null; }, 15);
    check("…and justin's browser no longer plays what skyler's sends", fromSkyler !== null, JSON.stringify(fromSkyler ?? (await hears(justin, skylerId))));
    check("…with skyler's microphone really let go", (await skyler.evaluate(() => window.magentoid.call.microphone)) === null);
    await justin.screenshot({ path: `${shots}/play-record.png` });
    await skyler.screenshot({ path: `${shots}/play-record-off.png` });

    // Signed in again, and into the circle again: a fresh start, as the bar says.
    await skyler.evaluate(() => fetch("/standin/signin/skyler", { redirect: "manual" }));
    await leave(skyler);
    await join(skyler);
    check("leaving and joining again brings the microphone back", (await until("back", async () => (await playersOf(justin)).some((p) => p.name === "skyler" && p.mic))) === true && /on the record in #magentoid/.test(await barOf(skyler)));
    await leave(skyler);
    await leave(justin);
  }

  if (wants("guest")) {
    console.log("\nA guest");
    const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const guest = await context.newPage();
    await guest.addInitScript(pretendMicrophone);
    guest.on("pageerror", (error) => console.log(`   [guest] page error: ${error.message}`));
    await guest.goto(`${home}/?name=justin#magentoid`);
    await guest.waitForFunction(() => window.magentoid?.here()?.welcome, null, { timeout: 15_000 });
    const welcome = await welcomeOf(guest);
    check("a guest who types somebody's name doesn't get it", welcome.name === "~justin" && !welcome.known, welcome.name);
    check("a guest is offered no box to write in", (await guest.locator("#panel textarea").count()) === 0, await guest.locator("#panel .foot").innerText());

    // The map names a guest as a guest, as the figures in the cave do.
    await justin.keyboard.press("m");
    const onTheMap = justin.locator("#map tr", { hasText: "magentoid" }).first();
    await onTheMap.locator(".who").waitFor({ timeout: 10_000 });
    const drawn = await until("on the map", async () => { const names = await onTheMap.locator(".who > *").evaluateAll((all) => all.map((one) => `${one.tagName}.${one.className}:${one.textContent.trim()}`)); return names.some((name) => name.includes("~justin")) ? names : null; }, 12);
    check("the map marks a guest, and names somebody signed in plainly", drawn !== null && drawn.includes("I.guest:~justin") && drawn.includes("B.:justin"), JSON.stringify(drawn));
    await justin.keyboard.press("Escape");

    // A guest's own browser never asks for the microphone in a Mood's cavern. This one has been doctored: it
    // takes the microphone anyway and sends it to everyone in the circle, and the game can't take it back.
    await join(justin);
    await guest.evaluate(async () => {
      const mesh = window.magentoid.call.mesh;
      mesh.setLocal(await navigator.mediaDevices.getUserMedia({ audio: true }));
      mesh.setLocal = () => {};
    });
    await guest.keyboard.press("v");
    await guest.locator("#dialog button", { hasText: "Join" }).click();
    check("a guest in a Mood's circle listens only", (await until("listening", async () => /listening only/.test(await barOf(guest)))) === true);
    check("the room gives the guest no microphone", (await until("no mic", async () => (await playersOf(justin)).some((p) => p.name === "~justin" && p.voice && !p.mic))) === true, JSON.stringify(await playersOf(justin)));
    const sent = await until("the doctored sound", async () => { const heard = await hears(justin, welcome.you); return heard?.loudest > 0.02 ? heard : null; }, 30);
    check("a doctored guest's sound does reach justin's browser", sent !== null, JSON.stringify(sent ?? (await hears(justin, welcome.you))));
    check("…and justin's browser doesn't play it", sent?.played === false, JSON.stringify(sent));
    check("…while the guest still hears justin", (await until("hears", async () => { const heard = await hears(guest); return heard?.loudest > 0.02 && heard.played ? true : null; }, 30)) === true);
    await leave(justin);
    await context.close();
  }

  if (wants("lantern")) {
    console.log("\nThe Magic Lantern");
    await travel(justin, "the Magic Lantern");
    await travel(skyler, "the Magic Lantern");
    await justin.keyboard.press("p");
    await justin.locator("#dialog input").first().fill("White Rabbit");
    const release = justin.locator(".programme button").first();
    await release.waitFor({ timeout: 15_000 });
    const title = await release.innerText();
    await release.click();
    const showOf = (page) => page.evaluate(() => ({ ...window.magentoid.link.state.show.toJSON() }));
    check("a Release goes on for both", (await until("on", async () => (await showOf(skyler)).kind === "release")) === true, title);
    const at = (page) => page.evaluate(() => { const v = document.querySelector("#lantern video"); return v ? { t: v.currentTime, paused: v.paused, ready: v.readyState } : null; });
    const rolling = await until("rolling", async () => { const [a, b] = [await at(justin), await at(skyler)]; return a && b && a.t > 2 && b.t > 2 ? [a, b] : null; }, 40);
    check("the film plays in both browsers", rolling !== null, JSON.stringify(rolling ?? [await at(justin), await at(skyler)]));
    if (rolling) {
      await wait(3000);
      const [a, b] = [await at(justin), await at(skyler)];
      check("…at the same moment, near enough", Math.abs(a.t - b.t) < 1.6, `justin ${a.t.toFixed(2)}s, skyler ${b.t.toFixed(2)}s`);
      await justin.screenshot({ path: `${shots}/play-lantern.png` });
      await skyler.locator("#theaterbar button", { hasText: "⏸" }).click();
      check("skyler pauses it, and it stops for justin", (await until("paused", async () => (await at(justin)).paused)) === true);
      await justin.evaluate(() => window.magentoid.link.send("show.seek", 20));
      await justin.locator("#theaterbar button", { hasText: "▶" }).click();
      const sought = await until("sought", async () => { const [a2, b2] = [await at(justin), await at(skyler)]; return a2.t > 20 && b2.t > 20 && !b2.paused ? [a2, b2] : null; }, 20);
      check("justin moves it on and plays, and both are there", sought !== null, sought ? `justin ${sought[0].t.toFixed(1)}s, skyler ${sought[1].t.toFixed(1)}s` : JSON.stringify([await at(justin), await at(skyler)]));
      await skyler.keyboard.press("e");
      await wait(1500);
      await skyler.screenshot({ path: `${shots}/play-watching.png` });
    }

    if (wants("screen")) {
      await justin.locator("#theaterbar button", { hasText: "Share my screen" }).click();
      const shared = await until("screen", async () => (await showOf(skyler)).kind === "screen", 10);
      check("justin's screen goes on for both", shared === true);
      const arrives = await until("picture", async () => skyler.evaluate(() => { const v = document.querySelector("#lantern video"); return v?.srcObject && v.videoWidth > 0 ? v.videoWidth : null; }), 20);
      check("…and its picture reaches skyler", arrives !== null, arrives ? `${arrives}px wide` : "no picture");

      // A watcher's browser, doctored to offer a picture of its own back to whoever's sharing. The room passes
      // the note (those two do have a screen to set up between them); it's justin's browser that must refuse it.
      const sharer = (await welcomeOf(justin)).you;
      await skyler.evaluate(async (to) => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 180;
        canvas.getContext("2d").fillRect(0, 0, 320, 180);
        const picture = canvas.captureStream(5);
        const pushy = new RTCPeerConnection();
        for (const track of picture.getTracks()) pushy.addTrack(track, picture);
        await pushy.setLocalDescription(await pushy.createOffer());
        window.magentoid.link.send("rtc", { to, purpose: "screen", data: { sdp: pushy.localDescription } });
      }, sharer);
      await wait(2500);
      const pushed = await justin.evaluate(() => window.magentoid.theater.theirScreen !== null);
      const still = await skyler.evaluate(() => { const v = document.querySelector("#lantern video"); return Boolean(v?.srcObject?.active && v.videoWidth > 0); });
      check("a watcher can't push a picture of their own at whoever's sharing", pushed === false && still === true, JSON.stringify({ takenByJustin: pushed, skylerStillWatching: still }));
      await justin.locator("#theaterbar button", { hasText: "Take it down" }).click();
      check("taken down, the screen goes dark for both", (await until("dark", async () => (await showOf(skyler)).kind === "")) === true);
    }
  }
} catch (error) {
  check(`the playtest ran to the end`, false, error.message.split("\n")[0]);
} finally {
  await browser.close();
}

const failed = results.filter((passed) => !passed).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exit(failed ? 1 : 0);
