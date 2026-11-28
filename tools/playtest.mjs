/**
 * A playtest by two pretend people: justin and skyler, each in a browser of
 * their own, walking the caverns together.
 *
 * It checks what no unit test can: that two real browsers find each other,
 * hear each other, have their words written into the Mood, and watch a film
 * in step. It needs the stand-in magenta and the game running with the
 * gateway (docs/how-its-built.md, "Trying it on your own machine"), and
 * Playwright with its Chromium:
 *
 *   node tools/playtest.mjs [http://localhost:5210]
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
async function until(what, ask, seconds = 20) {
  for (let i = 0; i < seconds * 4; i++) {
    const answer = await ask().catch(() => null);
    if (answer) return answer;
    await wait(250);
  }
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
    const hears = (page) =>
      page.evaluate(async () => {
        const voice = document.querySelector("body > audio");
        if (!voice?.srcObject) return 0;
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
        return loudest;
      });
    const heardBySkyler = await until("sound", async () => ((await hears(skyler)) > 0.02 ? true : null), 30);
    check("skyler's browser hears justin's microphone", heardBySkyler === true);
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

  if (wants("guest")) {
    console.log("\nA guest");
    const context = await browser.newContext({ viewport: { width: 1280, height: 760 } });
    const guest = await context.newPage();
    await guest.addInitScript(pretendMicrophone);
    await guest.goto(`${home}/?name=justin#magentoid`);
    await guest.waitForFunction(() => window.magentoid?.here()?.welcome, null, { timeout: 15_000 });
    const welcome = await welcomeOf(guest);
    check("a guest who types somebody's name doesn't get it", welcome.name === "~justin" && !welcome.known, welcome.name);
    check("a guest is offered no box to write in", (await guest.locator("#panel textarea").count()) === 0, await guest.locator("#panel .foot").innerText());
    await guest.keyboard.press("v");
    await guest.locator("#dialog button", { hasText: "Join" }).click();
    check("a guest in a Mood's circle listens only", (await until("listening", async () => /listening only/.test(await guest.locator("#callbar").innerText()))) === true);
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
