import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { boot, type ColyseusTestServer } from "@colyseus/testing";
import { HOLLOW, LANTERN } from "../world/atlas";
import { shapeOf } from "../world/cavern";
import { CavernRoom, type Welcome } from "./CavernRoom";
import { Keeper } from "./keeper";
import { httpMagenta } from "./magenta";
import { server } from "./main";
import { Releases } from "./releases";
import { standIn, type StandIn } from "./standin";
import { Tickets } from "./tickets";

/**
 * These tests run the real server, with a stand-in for magenta behind it, and
 * connect real clients the way browsers do. They check what the rule tests
 * can't: that a room turns requests into state properly, for more than one
 * traveller, and refuses what it should.
 */

const FILM = "Qmet33eDDm8p2rHciP1k9HVoQwmoAYT9ePn1zy7CnbumoZ";
const SONG = `Qm${"S".repeat(44)}`;
const listed = async () => [
  { ipfs_cid: FILM, page_title: FILM, title: "White Rabbit Intro", file_type: "video/mp4" },
  { ipfs_cid: SONG, page_title: SONG, title: "Shady Grove", file_type: "audio/flac" },
  { ipfs_cid: `Qm${"P".repeat(44)}`, title: "a picture", file_type: "image/png" },
];

let colyseus: ColyseusTestServer;
let magenta: StandIn;
let magentaUrl: string;
let closeMagenta: () => Promise<void>;
const tickets = new Tickets();

beforeAll(async () => {
  magenta = standIn();
  magenta.say("ops", "justin", "is it up?");
  magenta.say("ops", "re", "It is. I checked.");
  ({ url: magentaUrl, close: closeMagenta } = await magenta.listen());
  colyseus = await boot(server);
});
afterAll(async () => {
  await colyseus.shutdown();
  await closeMagenta();
});
beforeEach(async () => {
  await colyseus.cleanup();
  CavernRoom.house = {
    // Never left ticking: a test calls keeper.tick() when it wants the server to look at magenta.
    keeper: new Keeper(httpMagenta(magentaUrl, "https://pickipedia.xyz"), { live: 3_600_000, atlas: 3_600_000, extras: 3_600_000, block: 3_600_000 }),
    tickets,
    releases: new Releases("https://pickipedia.xyz", "https://ipfs.example", listed),
    openHouse: false,
  };
});

const until = async (what: () => unknown, why = "it never happened") => {
  for (let tries = 0; tries < 300; tries++) {
    if (what()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(why);
};

type Options = { name?: string; ticket?: string; from?: string };

/** Walk somebody into a cavern (making its room if need be), and note down everything they're told. */
async function enter(cavern: string, options: Options = {}, into?: CavernRoom) {
  const room = into ?? ((await colyseus.createRoom("cavern", { cavern })) as CavernRoom);
  const client = await colyseus.connectTo(room, options);
  const heard = { welcome: null as Welcome | null, news: [] as any[], place: [] as any[], notice: [] as string[], ring: [] as string[][], rtc: [] as any[] };
  client.onMessage("welcome", (welcome: Welcome) => (heard.welcome = welcome));
  client.onMessage("news", (news: any) => heard.news.push(news));
  client.onMessage("place", (place: any) => heard.place.push(place));
  client.onMessage("notice", (notice: string) => heard.notice.push(notice));
  client.onMessage("voice.ring", (ring: string[]) => heard.ring.push(ring));
  client.onMessage("rtc", (note: any) => heard.rtc.push(note));
  client.send("hello");
  await until(() => heard.welcome && heard.news.length, "never welcomed");
  const me = () => room.state.players.get(client.sessionId)!;
  /** Send a request and wait until the room has dealt with it. */
  const ask = async (type: string, message?: unknown) => {
    client.send(type, message);
    await room.waitForNextMessage();
  };
  return { room, client, heard, me, ask };
}

const known = (name: string) => ({ ticket: tickets.issue(name) });

describe("walking into a cavern", () => {
  it("tells a traveller where they are and what's been said there", async () => {
    const { heard, room } = await enter("ops", { name: "wanderer" });
    expect(heard.welcome).toMatchObject({ name: "~wanderer", known: false, onRecord: false, maySpeak: false, mayPutLinks: false });
    expect(heard.welcome!.cavern).toEqual(room["cavern"]);
    expect(heard.news[0].backlog).toBe(true);
    expect(heard.news[0].lines.map((line: any) => [line.who, line.text])).toEqual([
      ["justin", "is it up?"],
      ["re", "It is. I checked."],
    ]);
    expect(heard.news[0].lately).toMatchObject({ title: "ops", threads: [{ id: "ops.backups", title: "#backups" }], todo: [{ icon: "👀" }], seen: [{ name: "justin" }] });
  });

  it("knows somebody signed in to magenta by their ticket, and nobody else by their say-so", async () => {
    const { heard: justin } = await enter("ops", known("justin"));
    expect(justin.welcome).toMatchObject({ name: "justin", known: true, onRecord: true, maySpeak: true, mayPutLinks: true });
    const { heard: impostor } = await enter("general", { name: "justin" });
    expect(impostor.welcome).toMatchObject({ name: "~justin", known: false });
    // A ticket with its last letter changed. (Changed to something it isn't already: one time in 64 it ends in "A".)
    const real = tickets.issue("justin");
    const { heard: forger } = await enter("general", { name: "x", ticket: real.slice(0, -1) + (real.endsWith("A") ? "B" : "A") });
    expect(forger.welcome).toMatchObject({ name: "~x", known: false });
    const { heard: emergent } = await enter("general", { name: "Magent" });
    expect(emergent.welcome!.name).toBe("~Magent");
  });

  it("never gives a guest a name that could be a second session of somebody signed in", async () => {
    // Justin, with the game open twice: the second is told apart by a number.
    const first = await enter("ops", known("justin"));
    const second = await enter("ops", known("justin"), first.room);
    expect([first.me().name, second.me().name]).toEqual(["justin", "justin 2"]);
    // A stranger who types that very name, and one who types the name of whoever isn't here.
    const stranger = await enter("ops", { name: "justin 2" }, first.room);
    const another = await enter("ops", { name: "justin 3" }, first.room);
    expect([stranger.me().name, another.me().name]).toEqual(["~justin 2", "~justin 3"]);
    expect([stranger.me().known, another.me().known, second.me().known]).toEqual([false, false, true]);
    // Every name a room has given out says which it is: a guest's starts with "~", and nobody else's does.
    for (const player of first.room.state.players.values()) expect(player.name.startsWith("~"), player.name).toBe(!player.known);
  });

  it("brings each new line of the Mood in as it's said", async () => {
    const { heard } = await enter("ops", { name: "wanderer" });
    magenta.say("ops", "skyler", "dope");
    await CavernRoom.house.keeper.tick();
    await until(() => heard.news.length > 1, "the new line never came");
    expect(heard.news.at(-1).lines.map((line: any) => line.text)).toEqual(["dope"]);
    expect(heard.news.at(-1).backlog).toBeUndefined();
  });

  it("hears every Mood from the Hollow", async () => {
    const { heard } = await enter(HOLLOW, { name: "wanderer" });
    expect(heard.welcome!.cavern.id).toBe(HOLLOW);
    expect(new Set(heard.news[0].lines.map((line: any) => line.mood))).toContain("ops");
  });

  it("has no room for a cavern that isn't on the map", async () => {
    await expect(colyseus.createRoom("cavern", { cavern: "atlantis" })).rejects.toThrow();
    await expect(colyseus.createRoom("cavern", { cavern: "blogish" }), "an archived Mood").rejects.toThrow();
  });

  it("brings travellers in by the tunnel they came down, and not on top of each other", async () => {
    const first = await enter("ops", { name: "a", from: "ops.backups" });
    const second = await enter("ops", { name: "b", from: "ops.backups" }, first.room);
    const mouth = shapeOf(first.heard.welcome!.cavern).mouths.find((m) => m.to === "ops.backups")!;
    expect(Math.hypot(first.me().x - mouth.inside.x, first.me().z - mouth.inside.z)).toBeLessThan(0.5);
    expect(Math.hypot(second.me().x - first.me().x, second.me().z - first.me().z)).toBeGreaterThan(0.5);
    // Two guests who typed the same name can still be told apart.
    const third = await enter("ops", { name: "a" }, first.room);
    expect(third.me().name).toBe("~a 2");
  });

  it("tells the map who's where, and which of them magenta knows", async () => {
    await enter("ops", { name: "wanderer" });
    await enter(HOLLOW, known("justin"));
    const map = (await colyseus.http.get("/game/atlas")).data;
    expect(map.here).toEqual({ ops: [{ name: "~wanderer", known: false }], [HOLLOW]: [{ name: "justin", known: true }] });
    expect(Object.keys(map.atlas.caverns)).toContain(LANTERN);
  });
});

describe("moving", () => {
  it("lets a traveller walk, and refuses a leap", async () => {
    const { me, ask, heard } = await enter("ops", { name: "wanderer" });
    const start = { x: me().x, z: me().z };
    await ask("move", { x: start.x + 0.4, z: start.z - 0.4, f: 1.5 });
    expect(me()).toMatchObject({ x: start.x + 0.4, z: start.z - 0.4, facing: 1.5 });
    await ask("move", { x: start.x - 9, z: start.z - 9, f: 0 });
    expect(me().x, "still where they were").toBe(start.x + 0.4);
    await until(() => heard.place.length, "never told where they really are");
    expect(heard.place.at(-1)).toEqual({ x: start.x + 0.4, z: start.z - 0.4 });
  });

  it("refuses a step into the wall or into the fire, and anything that isn't a place", async () => {
    const { me, ask, room } = await enter("ops", { name: "wanderer" });
    const shape = shapeOf(room["cavern"]);
    // Put them in a tunnel mouth, at the very end of its alcove, as if they'd walked there.
    // Each step tried is a short one, well within a stride: it's where it lands that's wrong.
    const mouth = shape.mouths[0].at;
    Object.assign(me(), { x: mouth.x, z: mouth.z });
    await ask("move", { x: mouth.x, z: mouth.z + 0.4 });
    expect(me().z, "a step along the alcove").toBe(mouth.z + 0.4);
    await ask("move", { x: mouth.x, z: mouth.z + 1.1 });
    expect(me().z, "a step into the rock at its end").toBe(mouth.z + 0.4);

    Object.assign(me(), { x: 0, z: 1.8 });
    await ask("move", { x: 0, z: 1.1 });
    expect(me().z, "a step into the fire").toBe(1.8);

    for (const junk of [null, 7, "north", { x: NaN, z: 0 }, { x: "1", z: 2 }, { x: Infinity, z: 0 }, {}]) await ask("move", junk);
    expect(me()).toMatchObject({ x: 0, z: 1.8 });
  });
});

describe("the circle", () => {
  it("lets a guest listen in a Mood's cavern, and somebody known speak", async () => {
    const guest = await enter("ops", { name: "wanderer" });
    const justin = await enter("ops", known("justin"), guest.room);
    await guest.ask("voice", true);
    expect(guest.me()).toMatchObject({ voice: true, mic: false });
    await until(() => guest.heard.ring.length, "never told whom to ring");
    expect(guest.heard.ring).toEqual([[]]);

    await justin.ask("voice", true);
    expect(justin.me()).toMatchObject({ voice: true, mic: true });
    await until(() => justin.heard.ring.length, "never told whom to ring");
    expect(justin.heard.ring, "the newcomer rings whoever's already there").toEqual([[guest.client.sessionId]]);

    await guest.ask("speaking", true);
    await justin.ask("speaking", true);
    expect([guest.me().speaking, justin.me().speaking]).toEqual([false, true]);
    await justin.ask("voice", false);
    expect(justin.me()).toMatchObject({ voice: false, mic: false, speaking: false });
  });

  it("makes a listener of a speaker whose microphone goes off, until they join again", async () => {
    const justin = await enter("ops", known("justin"));
    await justin.ask("voice", true);
    await justin.ask("speaking", true);
    expect(justin.me()).toMatchObject({ voice: true, mic: true, speaking: true });

    // Their browser says what they say can't be written down any more (the scribe stopped).
    await justin.ask("voice.listen");
    expect(justin.me(), "still in the circle, to listen").toMatchObject({ voice: true, mic: false, speaking: false });
    // Nothing a browser can send takes the microphone back while it stays in.
    for (const [type, message] of [["speaking", true], ["voice", true], ["voice.listen", false], ["voice.listen", true]] as const) await justin.ask(type, message);
    expect(justin.me()).toMatchObject({ voice: true, mic: false, speaking: false });

    await justin.ask("voice", false);
    await justin.ask("voice", true);
    expect(justin.me(), "joining again starts afresh").toMatchObject({ voice: true, mic: true });
  });

  it("gives a guest no microphone in a Mood's cavern, whatever their browser asks", async () => {
    const guest = await enter("ops", { name: "wanderer" });
    for (const [type, message] of [["voice", true], ["speaking", true], ["voice.listen", false], ["voice", true]] as const) await guest.ask(type, message);
    expect(guest.me()).toMatchObject({ voice: true, mic: false, speaking: false });
  });

  it("lets anyone speak where there's no record to keep, and at an open house", async () => {
    const inTheHollow = await enter(HOLLOW, { name: "wanderer" });
    await inTheHollow.ask("voice", true);
    expect(inTheHollow.me().mic).toBe(true);
    expect(inTheHollow.heard.welcome).toMatchObject({ onRecord: false, maySpeak: true });

    CavernRoom.house.openHouse = true;
    const atTheOpenHouse = await enter("ops", { name: "wanderer" });
    await atTheOpenHouse.ask("voice", true);
    expect(atTheOpenHouse.me().mic).toBe(true);
    expect(atTheOpenHouse.heard.welcome).toMatchObject({ onRecord: false, maySpeak: true, mayPutLinks: true });
  });

  it("passes call set-up between two in the circle, and nobody else", async () => {
    const a = await enter("ops", known("justin"));
    const b = await enter("ops", known("skyler"), a.room);
    const outsider = await enter("ops", { name: "wanderer" }, a.room);
    await a.ask("voice", true);
    await b.ask("voice", true);

    await b.ask("rtc", { to: a.client.sessionId, purpose: "voice", data: { sdp: "an offer" } });
    await until(() => a.heard.rtc.length, "the note never arrived");
    expect(a.heard.rtc).toEqual([{ from: b.client.sessionId, purpose: "voice", data: { sdp: "an offer" } }]);

    await outsider.ask("rtc", { to: a.client.sessionId, purpose: "voice", data: { sdp: "let me in" } });
    await b.ask("rtc", { to: outsider.client.sessionId, purpose: "voice", data: {} });
    await b.ask("rtc", { to: a.client.sessionId, purpose: "screen", data: {} });
    await b.ask("rtc", { to: a.client.sessionId, purpose: "voice", data: "x".repeat(70_000) });
    await b.ask("rtc", "nonsense");
    await b.ask("time", 123);
    expect(a.heard.rtc).toHaveLength(1);
    expect(outsider.heard.rtc).toEqual([]);
  });
});

describe("the Magic Lantern", () => {
  it("puts a Release on for everyone, by its link", async () => {
    const { room, ask } = await enter(LANTERN, { name: "wanderer" });
    await ask("show.put", `https://pickipedia.xyz/wiki/Release:${FILM}`);
    await until(() => room.state.show.kind, "nothing went on");
    expect(room.state.show).toMatchObject({ kind: "release", src: FILM, title: "White Rabbit Intro", audio: false, by: "~wanderer", playing: true, position: 0, poster: `https://ipfs.example/ipfs/${FILM}/poster.jpg` });
    await ask("show.put", SONG);
    await until(() => room.state.show.src === SONG, "the song never went on");
    expect(room.state.show).toMatchObject({ title: "Shady Grove", audio: true, poster: "" });
  });

  it("says why when something can't go on", async () => {
    const { room, ask, heard } = await enter(LANTERN, { name: "wanderer" });
    await ask("show.put", "https://example.org/a-page");
    await ask("show.put", `Qm${"N".repeat(44)}`);
    await ask("show.put", `Qm${"P".repeat(44)}`);
    await ask("show.put", "https://example.org/live/master.m3u8");
    await ask("show.share");
    await until(() => heard.notice.length === 5, "wasn't told why");
    expect(heard.notice[0]).toMatch(/can't play that/);
    expect(heard.notice[1]).toMatch(/doesn't list that Release/);
    expect(heard.notice[2], "a Release that's a picture").toMatch(/doesn't list that Release/);
    expect(heard.notice[3]).toMatch(/Sign in to magenta to put a stream/);
    expect(heard.notice[4]).toMatch(/Sign in to magenta to share/);
    expect(room.state.show.kind).toBe("");
  });

  it("lets somebody known put a stream on, and anybody a YouTube video, from where its link says", async () => {
    const justin = await enter(LANTERN, known("justin"));
    await justin.ask("show.put", "https://example.org/live/master.m3u8");
    expect(justin.room.state.show).toMatchObject({ kind: "hls", src: "https://example.org/live/master.m3u8", title: "a stream from example.org" });
    const guest = await enter(LANTERN, { name: "wanderer" }, justin.room);
    await guest.ask("show.put", "https://youtu.be/dQw4w9WgXcQ?t=90");
    expect(justin.room.state.show).toMatchObject({ kind: "youtube", src: "dQw4w9WgXcQ", position: 90, by: "~wanderer" });
  });

  it("keeps one clock for the show: pause, play, seek, and rewind when it runs out", async () => {
    const { room, ask } = await enter(LANTERN, { name: "wanderer" });
    const show = room.state.show;
    await ask("show.put", FILM);
    await until(() => show.kind, "nothing went on");
    await ask("show.seek", 100);
    expect(show).toMatchObject({ playing: true, position: 100 });
    await ask("show.pause");
    expect(show.playing).toBe(false);
    expect(show.position).toBeGreaterThanOrEqual(100);
    await ask("show.play");
    expect(show.playing).toBe(true);
    await ask("show.ended", "some-other-film");
    expect(show.playing, "an old film's ending doesn't stop the new one").toBe(true);
    await ask("show.ended", FILM);
    expect(show).toMatchObject({ playing: false, position: 0, kind: "release" });
    await ask("show.seek", "the good part");
    expect(show.position).toBe(0);
    await ask("show.stop");
    expect(show.kind).toBe("");
  });

  it("shows a screen for as long as its owner stays, and passes its set-up between them and the audience", async () => {
    const justin = await enter(LANTERN, known("justin"));
    const guest = await enter(LANTERN, { name: "wanderer" }, justin.room);
    await justin.ask("show.share");
    expect(justin.room.state.show).toMatchObject({ kind: "screen", src: justin.client.sessionId, title: "justin's screen" });
    await guest.ask("rtc", { to: justin.client.sessionId, purpose: "screen", data: { want: true } });
    await until(() => justin.heard.rtc.length, "the request never arrived");
    expect(justin.heard.rtc[0]).toMatchObject({ from: guest.client.sessionId, purpose: "screen" });
    await justin.client.leave();
    await until(() => justin.room.state.show.kind === "", "the screen stayed up after its owner left");
  });

  it("has benches for one each, near enough to sit on", async () => {
    const a = await enter(LANTERN, { name: "a" });
    const b = await enter(LANTERN, { name: "b" }, a.room);
    const benches = shapeOf(a.heard.welcome!.cavern).seats;
    await a.ask("sit", 3);
    expect(a.me().seat, "too far away to sit").toBe(-1);
    a.me().x = benches[3].x + 1;
    a.me().z = benches[3].z + 1;
    b.me().x = benches[3].x - 1;
    b.me().z = benches[3].z + 1;
    await a.ask("sit", 3);
    await b.ask("sit", 3);
    expect([a.me().seat, b.me().seat]).toEqual([3, -1]);
    expect(a.me()).toMatchObject({ x: benches[3].x, z: benches[3].z });
    await a.ask("move", { x: benches[3].x + 0.3, z: benches[3].z });
    expect(a.me().x, "seated travellers stay put").toBe(benches[3].x);
    await a.ask("stand");
    await a.ask("sit", 99);
    expect(a.me().seat).toBe(-1);
  });

  it("is the only cavern with a screen", async () => {
    const { room, ask } = await enter("ops", known("justin"));
    await ask("show.put", FILM);
    await ask("show.share");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(room.state.show.kind).toBe("");
  });
});
