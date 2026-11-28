import { Room, type Client } from "colyseus";
import type { Cavern } from "../world/atlas";
import { WALK_SPEED, arrival, canStand, settle, shapeOf, type Shape } from "../world/cavern";
import { guestName } from "../world/people";
import { pause, play, putOn, readLink, seek, takeDown } from "../world/show";
import type { Keeper } from "./keeper";
import type { Releases } from "./releases";
import { CavernState, Player } from "./state";
import type { Tickets } from "./tickets";

/**
 * One cavern, and everyone in it.
 *
 * There's a room like this for each cavern that has somebody in it, made
 * when the first traveller walks in and gone when the last one leaves.
 * Walking through a tunnel is leaving one room and joining another.
 *
 * Browsers send *requests* ("I've walked to here", "put this film on"). The
 * room checks each against the rules and only then changes the state, which
 * Colyseus sends on to everyone. A browser can send anything at all, so
 * nothing it sends is trusted as it stands.
 */

/** What a room needs from outside. main.ts hands in the real ones; the tests, their own. */
export interface House {
  keeper: Keeper;
  tickets: Tickets;
  releases: Releases;
  /** Guests may speak and put any link on the screen (a preview, where nobody can sign in). */
  openHouse: boolean;
}

/** What a traveller is told as they walk in. */
export interface Welcome {
  /** The cavern as this room knows it, so the browser builds exactly the same walls. */
  cavern: Cavern;
  you: string;
  name: string;
  known: boolean;
  /** Whether this traveller's words here go on the record: written into the cavern's Mood, under their name. */
  onRecord: boolean;
  /** Whether they may speak in the circle here, or only listen. */
  maySpeak: boolean;
  /** Whether they may put any stream or file on the screen, not only Releases and YouTube. */
  mayPutLinks: boolean;
}

/**
 * Walking sends about ten messages a second, and starting a call sends a
 * burst on top. Many more than this is a broken browser or a hostile one,
 * and Colyseus disconnects it.
 */
const MAX_MESSAGES_PER_SECOND = 60;
/** The longest piece of call set-up one browser may send another through here. */
const SIGNAL_CHARS = 64_000;

export class CavernRoom extends Room<{ state: CavernState }> {
  static house: House;

  state = new CavernState();
  maxMessagesPerSecond = MAX_MESSAGES_PER_SECOND;

  private cavern!: Cavern;
  private shape!: Shape;
  private stopWatching: () => void = () => {};
  /** When each traveller last moved, to tell walking from flying. */
  private movedAt = new Map<string, number>();

  private get house(): House {
    return CavernRoom.house;
  }

  async onCreate(options: { cavern?: unknown }) {
    await this.house.keeper.ready();
    const cavern = this.house.keeper.atlas.caverns[String(options?.cavern)];
    if (!cavern) throw new Error(`there's no cavern called ${String(options?.cavern)}`);
    this.cavern = cavern;
    this.shape = shapeOf(cavern);
    this.stopWatching = this.house.keeper.watch(cavern.id, (news) => this.broadcast("news", news));
    this.tellTheMap();

    this.on("hello", (player, _, client) => this.greet(client, player));
    this.on("move", (player, to, client) => this.move(client, player, to));
    this.on("sit", (player, seat) => this.sit(player, seat));
    this.on("stand", (player) => {
      player.seat = -1;
    });

    // The circle: the cavern's call. The sound itself never comes through here: browsers send it
    // straight to each other. The room only says who's in, and passes their set-up notes along.
    this.on("voice", (player, on, client) => this.voice(client, player, on === true));
    this.on("speaking", (player, on) => {
      player.speaking = on === true && player.voice && player.mic;
    });
    // "I've no microphone now": the browser wouldn't give one, or (in a Mood's cavern) what they say can't be
    // written down any more (client/voice/call.ts). From here they only listen, and every other browser stops
    // playing what theirs sends. A browser can only say this of itself, and can't unsay it: a microphone comes
    // back by leaving the circle and joining again.
    this.on("voice.listen", (player) => {
      player.mic = false;
      player.speaking = false;
    });
    this.on("rtc", (player, note, client) => this.passAlong(client, player, note));

    // The Magic Lantern's screen. Anyone in the room may work it, as anyone may work a jukebox.
    const show = this.state.show;
    this.on("show.put", (player, link, client) => void this.putOn(client, player, link));
    this.on("show.share", (player, _, client) => this.shareScreen(client, player));
    this.on("show.play", () => this.theater && play(show, Date.now()));
    this.on("show.pause", () => this.theater && pause(show, Date.now()));
    this.on("show.seek", (_, to) => this.theater && typeof to === "number" && seek(show, to, Date.now()));
    this.on("show.stop", () => this.theater && takeDown(show));
    this.on("show.ended", (_, src) => {
      // Every browser says so when its copy runs out; the first to say it rewinds the show for all.
      if (!this.theater || show.src !== src || !show.playing || show.kind === "screen") return;
      pause(show, Date.now());
      seek(show, 0, Date.now());
    });

    // A browser's clock can be minutes out. It asks ours, so it can tell how far into a film we are.
    this.on("time", (_, asked, client) => client.send("time", { asked, now: Date.now() }));
  }

  /** Listen for one kind of request. Whoever sends it has to be in the room: a message can outrun a join, or trail a leave. */
  private on(type: string, handle: (player: Player, message: unknown, client: Client) => void) {
    this.onMessage(type, (client, message: unknown) => {
      const player = this.state.players.get(client.sessionId);
      if (player) handle(player, message, client);
    });
  }

  onJoin(client: Client, options: { ticket?: unknown; name?: unknown; from?: unknown }) {
    const signedIn = this.house.tickets.read(options?.ticket);
    const player = new Player();
    player.known = signedIn !== null;
    player.name = this.unusedName(signedIn ?? guestName(options?.name));

    // In by the tunnel they walked down. Others may be standing there, so step aside until there's room.
    const from = typeof options?.from === "string" ? options.from : null;
    const door = arrival(this.shape, from);
    const turnsAway = this.state.players.size;
    const place = settle(this.shape, {
      x: door.x + Math.cos(turnsAway * 2.4) * Math.min(3, turnsAway) * 0.8,
      z: door.z + Math.sin(turnsAway * 2.4) * Math.min(3, turnsAway) * 0.8,
    });
    player.x = place.x;
    player.z = place.z;
    player.facing = Math.atan2(-place.z, -place.x); // looking in, towards the middle

    this.state.players.set(client.sessionId, player);
    this.movedAt.set(client.sessionId, Date.now());
    this.tellTheMap();
  }

  /**
   * A browser says "hello" once it's ready to listen, and is told where it is
   * and what's been said. (Sent unasked as it joined, the answer could arrive
   * before the browser had its ears on.)
   */
  private greet(client: Client, player: Player) {
    const welcome: Welcome = {
      cavern: this.cavern,
      you: client.sessionId,
      name: player.name,
      known: player.known,
      onRecord: this.onRecord(player),
      maySpeak: this.maySpeak(player),
      mayPutLinks: this.mayPutLinks(player),
    };
    client.send("welcome", welcome);
    this.house.keeper
      .backlog(this.cavern.id)
      .then((news) => client.send("news", { ...news, backlog: true }))
      .catch(() => client.send("news", { lines: [], backlog: true, trouble: "magenta isn't answering, so this cavern is quiet for now." }));
  }

  onLeave(client: Client) {
    // If it was their screen on show, the show goes with them.
    if (this.state.show.kind === "screen" && this.state.show.src === client.sessionId) takeDown(this.state.show);
    this.state.players.delete(client.sessionId);
    this.movedAt.delete(client.sessionId);
    this.tellTheMap();
  }

  onDispose() {
    this.stopWatching();
  }

  private get theater(): boolean {
    return this.cavern.kind === "theater";
  }

  /** The record is a Mood's. Somebody known, in a Mood's cavern, speaks on it; the Hollow and the Magic Lantern keep none. */
  private onRecord(player: Player): boolean {
    return player.known && this.cavern.mood !== null;
  }

  /**
   * Who may speak in the circle. In a Mood's cavern, only somebody whose words
   * can be written down under their own name: a record with holes in it, where
   * a guest spoke and nobody can read what they said, is worse than none.
   *
   * The room can only say so (`mic`, in the state). The sound never passes
   * through here, so it's every listener's browser that keeps the rule, by
   * playing nobody the room hasn't given a microphone (client/voice/call.ts).
   */
  private maySpeak(player: Player): boolean {
    return this.house.openHouse || player.known || this.cavern.mood === null;
  }

  /**
   * Who may make everyone's browser fetch from an address of their choosing.
   * magenta has the same rule for pictures: a reader's browser never fetches
   * from somewhere nobody chose. Releases and YouTube are places we chose.
   */
  private mayPutLinks(player: Player): boolean {
    return this.house.openHouse || player.known;
  }

  private move(client: Client, player: Player, to: unknown) {
    const want = to as { x?: unknown; z?: unknown; f?: unknown } | null;
    if (!want || typeof want.x !== "number" || typeof want.z !== "number" || player.seat >= 0) return;
    const now = Date.now();
    const seconds = Math.min(1, (now - (this.movedAt.get(client.sessionId) ?? now)) / 1000);
    this.movedAt.set(client.sessionId, now);
    // Messages bunch up on a slow connection, so a traveller gets some slack. Not enough to cross a cavern in a blink.
    const reach = WALK_SPEED * seconds * 1.6 + 0.8;
    const far = Math.hypot(want.x - player.x, want.z - player.z);
    if (!(far <= reach) || !canStand(this.shape, { x: want.x, z: want.z })) {
      client.send("place", { x: player.x, z: player.z }); // "no: you're still here"
      return;
    }
    player.x = want.x;
    player.z = want.z;
    if (typeof want.f === "number" && Number.isFinite(want.f)) player.facing = want.f;
  }

  private sit(player: Player, seat: unknown) {
    const bench = typeof seat === "number" ? this.shape.seats[seat] : undefined;
    if (!bench || Math.hypot(bench.x - player.x, bench.z - player.z) > 3.5) return;
    if ([...this.state.players.values()].some((other) => other.seat === seat)) return;
    player.seat = seat as number;
    player.x = bench.x;
    player.z = bench.z;
    player.facing = -Math.PI / 2; // towards the screen
  }

  private voice(client: Client, player: Player, on: boolean) {
    if (player.voice === on) return;
    player.voice = on;
    player.speaking = false;
    player.mic = on && this.maySpeak(player);
    if (!on) return;
    // The newcomer rings everyone already in the circle; nobody rings the newcomer. So no two ever ring each other at once.
    const others = [...this.state.players.entries()].filter(([id, other]) => id !== client.sessionId && other.voice).map(([id]) => id);
    client.send("voice.ring", others);
  }

  /** Pass one browser's call set-up note to another, if those two have any business setting up a call. */
  private passAlong(client: Client, sender: Player, note: unknown) {
    const { to, purpose, data } = (note ?? {}) as { to?: unknown; purpose?: unknown; data?: unknown };
    if (typeof to !== "string" || to === client.sessionId) return;
    const receiver = this.state.players.get(to);
    const receiving = this.clients.find((other) => other.sessionId === to);
    if (!receiver || !receiving) return;
    if (purpose === "voice") {
      if (!sender.voice || !receiver.voice) return;
    } else if (purpose === "screen") {
      const show = this.state.show;
      if (show.kind !== "screen" || (show.src !== client.sessionId && show.src !== to)) return;
    } else {
      return;
    }
    if ((JSON.stringify(data) ?? "").length > SIGNAL_CHARS) return;
    receiving.send("rtc", { from: client.sessionId, purpose, data });
  }

  private async putOn(client: Client, player: Player, link: unknown) {
    if (!this.theater || typeof link !== "string" || link.length > 2000) return;
    const offer = readLink(link);
    if ("error" in offer) return client.send("notice", offer.error);

    const by = player.name;
    if (offer.kind === "release") {
      const release = await this.house.releases.find(offer.src);
      if (!release) return client.send("notice", "PickiPedia doesn't list that Release (or it isn't a film or a song).");
      putOn(this.state.show, { kind: "release", src: release.cid, title: release.title, poster: release.poster, page: release.page, audio: release.audio, by }, 0, Date.now());
      return;
    }
    if (offer.kind === "youtube") {
      const page = `https://www.youtube.com/watch?v=${offer.src}`;
      const poster = `https://i.ytimg.com/vi/${offer.src}/hqdefault.jpg`;
      putOn(this.state.show, { kind: "youtube", src: offer.src, title: "a YouTube video", poster, page, audio: false, by }, offer.start, Date.now());
      return;
    }
    if (!this.mayPutLinks(player)) return client.send("notice", "Sign in to magenta to put a stream or a file on. A Release or a YouTube link, anyone can.");
    const name = decodeURIComponent(new URL(offer.src).pathname.split("/").filter(Boolean).pop() ?? "");
    const title = offer.kind === "hls" ? `a stream from ${new URL(offer.src).hostname}` : name;
    const audio = /\.(mp3|m4a|ogg|oga|flac|wav)$/i.test(name);
    putOn(this.state.show, { kind: offer.kind, src: offer.src, title, poster: "", page: offer.src, audio, by }, 0, Date.now());
  }

  private shareScreen(client: Client, player: Player) {
    if (!this.theater) return;
    if (!this.mayPutLinks(player)) return client.send("notice", "Sign in to magenta to share your screen.");
    putOn(this.state.show, { kind: "screen", src: client.sessionId, title: `${player.name}'s screen`, poster: "", page: "", audio: false, by: player.name }, 0, Date.now());
  }

  /** Two guests may type the same name; the second becomes "~name 2". (Somebody signed in twice is "justin" and "justin 2".) */
  private unusedName(wanted: string): string {
    const used = new Set([...this.state.players.values()].map((player) => player.name));
    if (!used.has(wanted)) return wanted;
    for (let n = 2; ; n++) if (!used.has(`${wanted} ${n}`)) return `${wanted} ${n}`;
  }

  /** The map shows who's in each cavern, and which of them magenta knows. It reads that from here (main.ts). */
  private tellTheMap() {
    void this.setMetadata({ cavern: this.cavern.id, here: [...this.state.players.values()].map((player) => ({ name: player.name, known: player.known })) });
  }
}
