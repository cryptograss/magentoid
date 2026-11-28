/**
 * What's showing in the Magic Lantern, and how everyone stays at the same moment of it.
 *
 * The server never plays anything. It keeps a few facts: what is on, whether
 * it's playing, and "it was at second 42 when my clock said 12:00:07". From
 * those, every browser can work out where the picture should be right now,
 * and nudge its own player there. That's all "watching together" is.
 */

export type ShowKind = "release" | "youtube" | "hls" | "file" | "screen";

/** What a link somebody pasted turns out to be. */
export interface Offer {
  kind: Exclude<ShowKind, "screen">;
  /** A Release's CID, a YouTube video's id, or the address of a stream or a file. */
  src: string;
  /** Where to start, in seconds (a YouTube link can carry "t=90"). */
  start: number;
}

/** The facts the server keeps. (server/state.ts holds them in a form Colyseus can send.) */
export interface Show {
  /** "" when the screen is dark. */
  kind: string;
  src: string;
  title: string;
  poster: string;
  /** A page about it: the Release's page on PickiPedia, or the video's own. */
  page: string;
  /** Sound only: a Release that is a song, not a film. */
  audio: boolean;
  /** Who put it on. */
  by: string;
  playing: boolean;
  /** Where it was, in seconds, at the moment `at`. */
  position: number;
  /** The server's clock (milliseconds) when `position` was true. */
  at: number;
}

const YOUTUBE_HOSTS = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtube-nocookie.com"]);
const YOUTUBE_ID = /^[\w-]{11}$/;
/** An IPFS content id, old style (Qm…) or new (b…). */
const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})$/i;
const FILE = /\.(mp4|m4v|webm|mov|ogv|mp3|m4a|ogg|oga|flac|wav)$/i;

/** What can be put on, said plainly: shown when a link is none of them. */
export const PLAYABLE = "a Release, a YouTube link, an .m3u8 stream, or a link straight to a video or sound file";

/** Work out what a pasted link is. Nothing here is fetched: it only reads the text. */
export function readLink(pasted: string): Offer | { error: string } {
  const text = pasted.trim();
  const wiki = /^\[\[\s*Release:\s*([^\]|]+?)\s*(\|[^\]]*)?\]\]$/i.exec(text);
  const bare = wiki ? wiki[1] : text;
  if (CID.test(bare)) return { kind: "release", src: tidyCid(bare), start: 0 };

  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { error: `That isn't a link I can read. Paste ${PLAYABLE}.` };
  }
  if (url.protocol !== "https:") return { error: "Only https links play here." };
  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split("/").filter(Boolean);

  if (YOUTUBE_HOSTS.has(host)) {
    const id =
      host === "youtu.be" ? parts[0] : parts[0] === "watch" ? url.searchParams.get("v") : ["shorts", "live", "embed", "v"].includes(parts[0]) ? parts[1] : null;
    if (!id || !YOUTUBE_ID.test(id)) return { error: "That YouTube link doesn't name a video." };
    return { kind: "youtube", src: id, start: seconds(url.searchParams.get("t") ?? url.searchParams.get("start")) };
  }
  if (host === "pickipedia.xyz" || host === "www.pickipedia.xyz") {
    const release = /^Release:(.+)$/i.exec(decodeURIComponent(parts[1] ?? ""));
    if (parts[0] === "wiki" && release && CID.test(release[1])) return { kind: "release", src: tidyCid(release[1]), start: 0 };
    return { error: "On PickiPedia, only a Release's page plays here." };
  }
  if (parts[0] === "ipfs" && CID.test(parts[1] ?? "") && host.startsWith("ipfs.")) {
    return { kind: "release", src: tidyCid(parts[1]), start: 0 };
  }
  if (/\.m3u8$/i.test(url.pathname)) return { kind: "hls", src: url.href, start: 0 };
  if (FILE.test(url.pathname)) return { kind: "file", src: url.href, start: 0 };
  return { error: `I can't play that. Paste ${PLAYABLE}.` };
}

/** A CID as the gateway wants it: the new style is lower-case, though a wiki page title capitalises it. */
export function tidyCid(cid: string): string {
  return /^b/i.test(cid) ? cid.toLowerCase() : cid;
}

/** "90", "90s", "1m30s" or "1h2m3s", in seconds. Anything else is 0. */
function seconds(text: string | null): number {
  if (!text) return 0;
  if (/^\d+$/.test(text)) return Number(text);
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!match || !match[0]) return 0;
  return Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
}

export const DARK: Readonly<Show> = { kind: "", src: "", title: "", poster: "", page: "", audio: false, by: "", playing: false, position: 0, at: 0 };

/** Where the picture should be at `now` (the server's clock, in milliseconds). */
export function positionAt(show: Pick<Show, "playing" | "position" | "at">, now: number): number {
  return show.playing ? show.position + Math.max(0, now - show.at) / 1000 : show.position;
}

// Each of these changes `show` in place, so the server can hand them its own copy (server/state.ts).

export function putOn(show: Show, what: Omit<Show, "playing" | "position" | "at">, start: number, now: number) {
  Object.assign(show, what, { playing: true, position: Math.max(0, start), at: now });
}

export function play(show: Show, now: number) {
  if (!show.kind || show.playing) return;
  show.playing = true;
  show.at = now;
}

export function pause(show: Show, now: number) {
  if (!show.kind || !show.playing) return;
  show.position = positionAt(show, now);
  show.playing = false;
  show.at = now;
}

export function seek(show: Show, to: number, now: number) {
  if (!show.kind || !Number.isFinite(to)) return;
  show.position = Math.max(0, to);
  show.at = now;
}

export function takeDown(show: Show) {
  Object.assign(show, DARK);
}

/**
 * Should a browser jump its player to where the show is? Only when it has
 * drifted far enough to notice: a player that's a quarter second out is left
 * alone, since jumping it would be worse than the drift.
 */
export function hasDrifted(playerAt: number, shouldBeAt: number, playing: boolean): boolean {
  return Math.abs(playerAt - shouldBeAt) > (playing ? 1.5 : 0.35);
}
