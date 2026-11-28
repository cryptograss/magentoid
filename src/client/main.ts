import "./hud/style.css";
import type { Welcome } from "../server/CavernRoom";
import type { News } from "../server/keeper";
import type { Hello, MapNow } from "../server/main";
import type { LiveMood } from "../server/magenta";
import type { Release } from "../server/releases";
import { START } from "../world/atlas";
import { WALK_SPEED, mouthAt, shapeOf, walk, type Shape } from "../world/cavern";
import { colourOf } from "../world/people";
import { CallBar } from "./hud/callBar";
import { ask, button, byId, el, toast, typing } from "./hud/dom";
import { FeedPanel } from "./hud/feedPanel";
import { MapPanel } from "./hud/mapPanel";
import { Input } from "./input";
import { MagentaApi } from "./magenta";
import { Link } from "./net";
import { CavernView } from "./scene/cavernView";
import { Traveller, Wisp, type Seen } from "./scene/figures";
import { ScreenView } from "./scene/screen";
import { Stage } from "./scene/stage";
import { Theater } from "./theater/theater";
import { Call } from "./voice/call";

/**
 * Where it all starts in the browser, and where the parts are joined up.
 *
 * Each part does one thing and knows nothing of the others: the stage draws,
 * the link talks to the server, the panel shows the Mood's talk, the call
 * carries voices, the theater keeps the picture in step. This file is the
 * only one that knows them all. It walks the traveller, and when they pass
 * through a tunnel it tells every part that the cavern has changed.
 */

/** The game's own address, wherever it's served from: its own at a preview, /magentoid/ on magenta. */
const home = new URL(".", document.baseURI);
const fromServer = async <T>(path: string): Promise<T> => {
  const answer = await fetch(new URL(`game/${path}`, home), { credentials: "same-origin" });
  if (!answer.ok) throw new Error(`the server said ${answer.status}`);
  return answer.json() as Promise<T>;
};

/** How often your place is sent to the server, in milliseconds. */
const TELL_EVERY = 100;
/** How near a bench you must be to sit on it. */
const BENCH_REACH = 3.2;

/** Everything that belongs to the cavern you're in, and is thrown away when you leave it. */
interface Here {
  welcome: Welcome;
  shape: Shape;
  view: CavernView;
  screen: ScreenView | null;
  me: Traveller;
  facing: number;
  others: Map<string, Traveller>;
  wisps: Map<string, Wisp>;
  live: LiveMood | undefined;
}

void arrive();

/** The way in: find out who this is, and wait for them to press the button. */
async function arrive() {
  const says = byId("doorSays");
  let hello: Hello;
  try {
    hello = await fromServer<Hello>("hello");
  } catch {
    says.textContent = "The way down is blocked: the server isn't answering. Try again in a minute.";
    return;
  }
  if (hello.magenta) byId<HTMLAnchorElement>("magentaLink").href = `${hello.magenta}/`;

  const wanted = new URLSearchParams(location.search).get("name");
  const name = byId<HTMLInputElement>("name");
  name.value = wanted ?? localStorage.getItem("magentoid.name") ?? "";
  if (hello.me) {
    says.textContent = `magenta knows you: you'll walk in as ${hello.me}.`;
    byId("nameRow").hidden = true;
  } else {
    says.textContent = hello.sameOrigin
      ? "You're not signed in to magenta, so you'll walk in as a guest: you can look, listen and watch, but not speak in a Mood."
      : "This is a preview, so everyone here is a guest, and nothing said is recorded.";
  }
  const form = byId<HTMLFormElement>("doorForm");
  form.hidden = false;
  const walkIn = () => {
    localStorage.setItem("magentoid.name", name.value);
    byId("door").hidden = true;
    void start(hello, name.value);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    walkIn();
  });
  // A link with a name in it (…/?name=skyler) walks straight in.
  if (wanted) walkIn();
  else (hello.me ? byId("walkIn") : name).focus();
}

async function start(hello: Hello, name: string) {
  const canvas = byId<HTMLCanvasElement>("stage");
  const stage = new Stage(canvas);
  const link = new Link(home.href.replace(/\/$/, ""));
  const magenta = new MagentaApi(hello.magenta);
  const panel = new FeedPanel(hello, magenta);
  const map = new MapPanel(() => readMap());
  const call = new Call(link, hello, magenta, (state) => callBar.draw(state), toast);
  const callBar = new CallBar(call);
  const theater = new Theater(link, hello, () => fromServer<{ releases: Release[] }>("releases").then((answer) => answer.releases).catch(() => []));
  for (const id of ["where", "buttons", "bars"]) byId(id).hidden = false;

  let here: Here | null = null;
  let travelling = false;
  let mapNow: MapNow | null = null;
  let ticket = hello.ticket;

  async function readMap(): Promise<MapNow | null> {
    try {
      mapNow = await fromServer<MapNow>("atlas");
      if (mapNow.block) byId("block").textContent = `block ${mapNow.block.toLocaleString("en")}`;
      warmTheMouths();
    } catch {
      return null;
    }
    return mapNow;
  }

  /** Light each tunnel by how lively the Mood beyond it is, in the colour of whoever spoke there last. */
  function warmTheMouths() {
    if (!here || !mapNow) return;
    for (const mouth of here.shape.mouths) {
      const mood = mapNow.moods[mouth.to];
      const someone = (mapNow.here[mouth.to]?.length ?? 0) > 0;
      here.view.warm(mouth.to, Math.max(mood?.warmth ?? 0.3, someone ? 0.8 : 0), mood?.lastBy ? colourOf(mood.lastBy) : here.view.tint);
    }
  }

  /** Point the camera at your traveller. In the Magic Lantern, part-way towards the screen, so the picture's in view from the door. */
  function lookAt(atOnce = false) {
    if (!here) return;
    const screen = here.shape.screen;
    if (screen) stage.follow(here.me.x * 0.7, here.me.z * 0.6 + screen.z * 0.4 + 3, atOnce);
    else stage.follow(here.me.x, here.me.z, atOnce);
  }

  /** Walk into a cavern: by a tunnel (`from` is where you came from), by the map, or by a link. */
  async function go(to: string, from: string | null) {
    if (travelling) return;
    travelling = true;
    canvas.style.transition = "opacity 0.22s";
    canvas.style.opacity = "0";
    call.hangUp();
    theater.leave();
    let welcome: Welcome;
    try {
      welcome = await link.enter(to, { from, ticket, name });
    } catch (error) {
      travelling = false;
      // The room we were in is already left behind, so there's no staying put. Back to the Hollow.
      if (to !== START) {
        toast(`That way is blocked (${(error as Error).message}). You find yourself back in the Hollow.`);
        return go(START, null);
      }
      canvas.style.opacity = "1";
      toast("The server isn't answering. Trying again shortly…");
      setTimeout(() => void go(START, null), 4000);
      return;
    }

    if (here) {
      stage.scene.remove(here.view.group, here.me.group, ...[...here.others.values(), ...here.wisps.values()].map((figure) => figure.group));
      if (here.screen) stage.scene.remove(here.screen.group);
      here.view.dispose();
      here.screen?.dispose();
      for (const figure of [here.me, ...here.others.values(), ...here.wisps.values()]) figure.dispose();
    }
    const shape = shapeOf(welcome.cavern);
    const view = new CavernView(shape);
    const screen = shape.screen ? new ScreenView(shape.screen) : null;
    const me = new Traveller(colourOf(welcome.name), true);
    stage.scene.add(view.group, me.group);
    if (screen) stage.scene.add(screen.group);
    // The room's state arrives a moment after the welcome. Until it does, stand where the tunnel comes in.
    const placed = link.state?.players?.get(welcome.you);
    const spot = placed ?? shape.mouths.find((mouth) => mouth.to === from)?.inside ?? shape.mouths[0]?.inside ?? { x: 0, z: 0 };
    me.x = spot.x;
    me.z = spot.z;
    here = { welcome, shape, view, screen, me, facing: Math.atan2(-spot.z, -spot.x), others: new Map(), wisps: new Map(), live: undefined };

    stage.sitAt(null);
    stage.wide = screen !== null;
    lookAt(true);
    byId("place").textContent = welcome.cavern.title;
    byId("about").textContent = welcome.cavern.kind === "hollow" ? "where every Mood meets" : welcome.cavern.kind === "theater" ? "watch something together" : "";
    document.title = `${welcome.cavern.title} · Magentoid`;
    history.replaceState(null, "", `#${encodeURIComponent(welcome.cavern.id)}`);
    panel.enter(welcome);
    map.at(welcome.cavern.id);
    theater.enter(welcome, screen);
    callBar.enter(welcome);
    warmTheMouths();
    canvas.style.opacity = "1";
    travelling = false;
  }

  link.on("news", (news: News & { backlog?: boolean; trouble?: string }) => {
    panel.news(news);
    if (!here) return;
    if (news.live) here.live = news.live;
    if (news.lately?.description) byId("about").textContent = news.lately.description;
  });
  // The server's "no, you're still here", when it wouldn't have the step we told it.
  link.on("place", (place: { x: number; z: number }) => {
    if (here) Object.assign(here.me, place);
  });
  link.on("notice", (text: string) => toast(text));
  link.on("rtc", (note: { from: string; purpose: string; data: unknown }) => {
    if (note.purpose === "voice") call.hear(note.from, note.data);
    else theater.hear(note.from, note.data);
  });
  link.onLost = () => {
    const where = here?.welcome.cavern.id ?? START;
    toast("The line to the server dropped. Finding the way back…");
    call.hangUp();
    // The server may have restarted, and old tickets with it: ask who we are again before going back in.
    setTimeout(async () => {
      ticket = await fromServer<Hello>("hello").then((again) => again.ticket).catch(() => ticket);
      void go(where, null);
    }, 1500);
  };

  panel.onLine = () => here?.view.leap();
  panel.travel = (to) => void go(to, null);
  map.travel = (to) => void go(to, null);
  theater.onWatching = (watching) => stage.sitAt(watching && here?.screen ? here.screen.view() : null);

  /** The bench you could sit on from here, if there's one near and nobody's on it. */
  function benchNear(): number {
    if (!here) return -1;
    const taken = new Set([...(link.state?.players?.values() ?? [])].map((player) => player.seat));
    let nearest = -1;
    let reach = BENCH_REACH;
    here.shape.seats.forEach((seat, i) => {
      const far = Math.hypot(seat.x - here!.me.x, seat.z - here!.me.z);
      if (far < reach && !taken.has(i)) [nearest, reach] = [i, far];
    });
    return nearest;
  }
  const seated = () => (link.state?.players?.get(here?.welcome.you ?? "")?.seat ?? -1) >= 0;

  function sitOrStand() {
    if (!here?.screen) return;
    if (seated()) {
      link.send("stand");
      theater.setWatching(false);
      return;
    }
    const bench = benchNear();
    if (bench >= 0) {
      link.send("sit", bench);
      theater.setWatching(true);
    } else {
      theater.setWatching(!theater.watching); // standing at the back
    }
  }

  function help() {
    void ask(
      "Getting about",
      [
        el("p", { text: "Walk with the arrow keys or W A S D. On a phone, drag a thumb across the cave." }),
        el("p", { text: "Every tunnel leads to a Mood, and its name is over it. Walk in. The way back is always the tunnel at the bottom of the screen. The brighter a tunnel glows, the more has been said in there lately." }),
        el("p", { text: "M: the map (go anywhere). T: the Mood's talk. V: join or leave the circle (the cavern's call). Space: mute. In the Magic Lantern: P to put something on, E at a bench to sit and watch." }),
        el("p", { text: "A light hanging by a fire is an emergent at work in that Mood. The fire leaps when somebody says something there." }),
      ],
      ["Right"],
    );
  }

  const input = new Input(canvas, (key) => {
    if (key === "Escape") return map.close();
    if (key === "m") return map.toggle();
    if (map.open) return;
    if (key === "t") panel.toggle();
    if (key === "v") void callBar.toggle();
    if (key === " " && call.state.inCircle) call.toggleMute();
    if (key === "e") sitOrStand();
    if (key === "p") void theater.openProgramme();
    if (key === "h" || key === "?") help();
    if (key === "Enter") byId("panel").querySelector("textarea")?.focus();
  });
  byId("helpButton").addEventListener("click", help);

  const hint = byId("hint");
  let hintNow = "";
  function setHint(text: string, press?: () => void) {
    if (text === hintNow) return;
    hintNow = text;
    // On a phone there's no E key: the hint itself is the button.
    hint.replaceChildren(press ? button(text, press) : text);
  }

  // For looking under the bonnet from the browser's console (and for tools/playtest.mjs): the parts, as they are now.
  Object.assign(window, { magentoid: { link, call, theater, stage, here: () => here } });

  let last = performance.now();
  let told = 0;
  let toldPlace = "";
  let theaterAt = 0;
  let mapAt = 0;
  const began = last;

  function frame(now: number) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const time = now / 1000;
    if (now - mapAt > 20_000 && !map.open) {
      mapAt = now;
      void readMap();
    }
    const players = link.state?.players;
    if (!here || travelling || !players) return stage.render(dt);
    const { me, shape, welcome } = here;
    const mine = players.get(welcome.you);

    // Walking. Your own traveller goes where your keys say at once; the server is told, and can say no.
    const heading = typing() || map.open ? { x: 0, z: 0 } : input.heading();
    const pace = Math.hypot(heading.x, heading.z);
    if (mine && mine.seat >= 0) {
      // Sitting: you are where the bench is. Steering stands you up.
      me.x = mine.x;
      me.z = mine.z;
      here.facing = mine.facing;
      if (pace > 0) sitOrStand();
    } else if (pace > 0) {
      const to = walk(shape, me, heading.x * WALK_SPEED * dt, heading.z * WALK_SPEED * dt);
      me.x = to.x;
      me.z = to.z;
      here.facing = Math.atan2(heading.z, heading.x);
      const mouth = mouthAt(shape, me);
      if (mouth) return void go(mouth.to, welcome.cavern.id);
    }
    const place = `${me.x.toFixed(2)},${me.z.toFixed(2)},${here.facing.toFixed(2)}`;
    if (now - told > TELL_EVERY && place !== toldPlace && !(mine && mine.seat >= 0)) {
      told = now;
      toldPlace = place;
      link.send("move", { x: me.x, z: me.z, f: here.facing });
    }

    // Everyone else: glide to where the server last said they were.
    const inCircle = new Set<string>();
    let circle = 0;
    for (const [id, player] of players) {
      if (player.voice) circle++;
      if (id === welcome.you) {
        me.update({ ...(player as Seen), x: me.x, z: me.z, facing: here.facing }, time, dt, pace);
        continue;
      }
      let other = here.others.get(id);
      if (!other) {
        other = new Traveller(colourOf(player.name), false);
        other.x = player.x;
        other.z = player.z;
        here.others.set(id, other);
        stage.scene.add(other.group);
      }
      const far = Math.hypot(player.x - other.x, player.z - other.z);
      other.x += (player.x - other.x) * Math.min(1, dt * 10);
      other.z += (player.z - other.z) * Math.min(1, dt * 10);
      other.update(player as Seen, time, dt, Math.min(1, far * 4));
      if (player.voice) {
        inCircle.add(id);
        call.setDistance(id, Math.hypot(other.x - me.x, other.z - me.z));
      }
    }
    for (const [id, other] of here.others) {
      if (players.has(id)) continue;
      stage.scene.remove(other.group);
      other.dispose();
      here.others.delete(id);
    }
    if (call.state.inCircle) call.keepOnly(inCircle);
    callBar.count(circle);

    // The emergents at work in this Mood hang by its fire.
    const busy = here.live?.busy ?? [];
    busy.forEach((work, slot) => {
      let wisp = here!.wisps.get(work.emergent);
      if (!wisp) {
        wisp = new Wisp(work.emergent, slot, shape.fire ?? { x: 0, z: 0 });
        here!.wisps.set(work.emergent, wisp);
        stage.scene.add(wisp.group);
      }
      wisp.update(work.doing, time);
    });
    for (const [emergent, wisp] of here.wisps) {
      if (busy.some((work) => work.emergent === emergent)) continue;
      stage.scene.remove(wisp.group);
      wisp.dispose();
      here.wisps.delete(emergent);
    }

    if (here.screen && now - theaterAt > 300) {
      theaterAt = now;
      theater.tick();
    }
    if (here.screen) {
      if (seated()) setHint("Stand up (E)", sitOrStand);
      else if (benchNear() >= 0) setHint("Sit and watch (E)", sitOrStand);
      else setHint("");
    } else if (now - began < 25_000) {
      setHint(matchMedia("(pointer: coarse)").matches ? "Drag a thumb across the cave to walk. Tunnels lead to Moods." : "Arrow keys or W A S D to walk. Tunnels lead to Moods. M is the map, H is help.");
    } else {
      setHint("");
    }

    here.view.update(time, dt);
    here.screen?.update(time);
    lookAt();
    stage.render(dt);
  }
  requestAnimationFrame(frame);

  // A link to another cavern (…/#ops), followed while already down here, is a way to travel too.
  addEventListener("hashchange", () => {
    const to = decodeURIComponent(location.hash.slice(1));
    if (to && to !== here?.welcome.cavern.id) void go(to, null);
  });

  // Where to begin: the cavern named in the address (…/#ops), or the Hollow.
  const asked = decodeURIComponent(location.hash.slice(1));
  await go(asked || START, null);
  void readMap();
}
