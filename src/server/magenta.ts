import type { MoodSummary } from "../world/atlas";
import { EMERGENTS } from "../world/people";

/**
 * The one place this server talks to magenta.
 *
 * Everything it asks is public (anyone can read a Mood), except `me`, which
 * passes a browser's own cookie along to ask whose browser it is. Each answer
 * is boiled down here to the few things the game shows, so the rest of the
 * server never sees magenta's own shapes; if magenta changes one, this is the
 * file to mend.
 *
 * `Magenta` is the list of questions. `httpMagenta` asks them of a real
 * magenta; the tests ask them of a made-up one (server/standin.ts).
 */

/** One thing somebody said. */
export interface Line {
  id: string;
  who: string;
  /** A person, not an emergent. */
  human: boolean;
  /** What they said, as they wrote it (markdown), cut short if it runs long. */
  text: string;
  /** When: an ISO time, and the Ethereum block, which is how magenta tells time. */
  at: string;
  block: number | null;
  /** Which Mood it was said in, when that isn't the cavern's own: the Hollow hears them all. */
  mood?: string;
}

/** Something that happened around a Mood that nobody said: a deploy, a merge, a wiki edit. */
export interface Happening {
  id: string;
  at: string;
  icon: string;
  text: string;
  link: string;
}

/** A Mood as it is this second. */
export interface LiveMood {
  /** When something was last said there. A change means there's something new to fetch. */
  said: string | null;
  /** The emergents at work there now, and what each is doing. */
  busy: { emergent: string; doing: string }[];
  typing: string[];
  recording: string[];
}

export interface Todo {
  task: string;
  who: string[];
  icon: string;
  link: string;
}

/** A person, and when they last spoke in a Mood. */
export interface Seen {
  name: string;
  at: string;
}

export interface Page {
  /** Oldest first. */
  lines: Line[];
  happenings: Happening[];
  /** The id of the oldest thing on the page, to ask for the page before it. */
  earliest: string | null;
  hasEarlier: boolean;
}

export interface Magenta {
  moods(): Promise<{ moods: MoodSummary[]; names: string[] }>;
  live(): Promise<Record<string, LiveMood>>;
  turns(slug: string, ask?: { after?: string; before?: string; limit?: number }): Promise<Page>;
  todo(slug: string): Promise<Todo[]>;
  seen(slug: string): Promise<Seen[]>;
  /** The newest things said anywhere in magenta, oldest first. */
  recent(): Promise<Line[]>;
  block(): Promise<number | null>;
  /** Whose browser sends this cookie: a name, or null for nobody signed in. */
  me(cookie: string): Promise<string | null>;
}

/** The longest a line is kept. Longer ones end in "…", and the panel links to the whole message. */
export const LINE_CHARS = 1400;

/** How much of each message magenta's list of the newest ones carries. */
const RECENT_CHARS = 140;

/** The cookie magenta signs a browser in with. Nothing else a browser sends is passed on. */
const DEVICE_COOKIE = /(?:^|;\s*)(mood_device=[^;]+)/;

export function httpMagenta(base: string, pickipedia: string): Magenta {
  async function ask(path: string, headers: Record<string, string> = {}): Promise<any> {
    const answer = await fetch(`${base}${path}`, {
      headers: { "User-Agent": "magentoid (the caverns under magenta)", ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    if (!answer.ok) throw new Error(`magenta said ${answer.status} to ${path.split("?")[0]}`);
    return answer.json();
  }
  const mood = (slug: string) => `/api/moods/${encodeURIComponent(slug)}`;

  // Reading a Mood's talk is the one heavy thing asked of magenta: a second or more of its time, each.
  // So they're asked one after another, never side by side, however many caverns want reading at once.
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const mine = queue.then(work, work);
    queue = mine.catch(() => undefined);
    return mine;
  };

  return {
    async moods() {
      const body = await ask("/api/moods/");
      return {
        moods: list(body?.moods).map(toSummary),
        names: list(body?.people).map((person) => text(person?.name)).filter(Boolean),
      };
    },
    async live() {
      const body = await ask("/api/moods/live/");
      return Object.fromEntries(Object.entries(body?.moods ?? {}).map(([slug, raw]) => [slug, toLive(raw)]));
    },
    async turns(slug, { after, before, limit } = {}) {
      const query = new URLSearchParams();
      if (after) query.set("after", after);
      if (before) query.set("before", before);
      if (limit) query.set("limit", String(limit));
      return toPage(await inTurn(() => ask(`${mood(slug)}/turns/?${query}`)), pickipedia);
    },
    async todo(slug) {
      const body = await ask(`${mood(slug)}/todo/`);
      return list(body?.items)
        .filter((item) => !item?.done)
        .map((item) => ({
          task: text(item?.task),
          who: list(item?.who).map(text),
          icon: text(body?.types?.[text(item?.type)]?.[0]) || "•",
          link: httpsOnly(item?.link),
        }));
    },
    async seen(slug) {
      const body = await ask(`${mood(slug)}/humans/`);
      return list(body?.here).map((person) => ({ name: text(person?.name), at: text(person?.at) }));
    },
    async recent() {
      const body = await ask("/api/moods/recent/");
      return list(body?.events)
        .filter((event) => event?.id && event?.who && event?.text)
        .map((event) => ({
          id: text(event.id),
          who: text(event.who),
          human: !(text(event.who).toLowerCase() in EMERGENTS),
          // This list gives only the start of what was said. Say so, where it was cut.
          text: text(event.text).length >= RECENT_CHARS ? `${text(event.text).trimEnd()}…` : text(event.text),
          at: text(event.at),
          block: null,
          mood: text(event.mood),
        }))
        .reverse();
    },
    async block() {
      const body = await ask("/api/block/");
      return typeof body?.height === "number" ? body.height : null;
    },
    async me(cookie) {
      const device = DEVICE_COOKIE.exec(cookie)?.[1];
      if (!device) return null;
      const body = await ask("/api/auth/me/", { Cookie: device });
      return typeof body?.name === "string" && body.name ? body.name : null;
    },
  };
}

// What follows turns magenta's answers into the game's. Each is its own function so the tests can hand them answers.

export function toSummary(raw: any): MoodSummary {
  const humans = raw?.temperature?.humans ?? {};
  const emergents = raw?.temperature?.emergents ?? {};
  const humanLast = text(humans.last_at);
  const emergentLast = text(emergents.last_at);
  // A person's word warms a cavern more than an emergent's: emergents say a great deal.
  const heat = number(humans.warm) + number(emergents.warm) * 0.4;
  return {
    slug: text(raw?.slug),
    title: text(raw?.title) || text(raw?.slug),
    description: text(raw?.description),
    threadOf: text(raw?.thread_of) || null,
    archived: raw?.archived === true,
    messages: number(raw?.message_count),
    bornAtBlock: typeof raw?.eth_blockheight === "number" ? raw.eth_blockheight : null,
    lastAt: text(raw?.last_at) || null,
    lastBy: (humanLast > emergentLast ? text(humans.last_by) : text(emergents.last_by)) || null,
    warmth: 1 - Math.exp(-heat / 5),
    people: list(raw?.participants).map(text),
  };
}

export function toLive(raw: any): LiveMood {
  return {
    said: text(raw?.said) || null,
    busy: list(raw?.activities).map((activity) => ({ emergent: text(activity?.emergent), doing: text(activity?.doing) || "at work" })),
    typing: list(raw?.typing).map(text),
    recording: list(raw?.recording).map(text),
  };
}

export function toPage(body: any, pickipedia: string): Page {
  const lines: Line[] = list(body?.turns)
    .filter((turn) => turn?.id && !turn.deleted && text(turn.text).trim())
    .map((turn) => ({
      id: text(turn.id),
      who: text(turn.sender),
      human: turn.is_human === true,
      text: clip(text(turn.text)),
      at: text(turn.created_at),
      block: typeof turn.block === "number" ? turn.block : null,
    }));
  const happenings = list(body?.events)
    .map((event) => toHappening(event, pickipedia))
    .filter((happening): happening is Happening => happening !== null);
  // The page before this one is asked for by its oldest item, of whatever kind.
  const everything = ["turns", "steps", "quiet", "thoughts", "compactions", "events"].flatMap((kind) => list(body?.[kind]));
  const oldest = everything.reduce<any>((first, item) => (item?.created_at && (!first || item.created_at < first.created_at) ? item : first), null);
  return { lines, happenings, earliest: oldest ? text(oldest.id) : null, hasEarlier: body?.has_earlier === true };
}

/** One event in a few plain words, or null for the kinds not worth a line. */
export function toHappening(event: any, pickipedia: string): Happening | null {
  const base = { id: text(event?.id), at: text(event?.created_at) };
  const by = text(event?.by);
  switch (event?.type) {
    case "deploy": {
      if (event.state !== "finished" && event.state !== "failed") return null;
      const what = event.state === "failed" ? "redeploy failed" : "redeployed";
      return { ...base, icon: "🖥️", text: `${text(event.server)} ${what}${by ? `, by ${by}` : ""}`, link: httpsOnly(event.note) };
    }
    case "merged":
      return { ...base, icon: "🪢", text: `${by || "someone"} merged ${text(event.pull) || text(event.title)}`, link: httpsOnly(event.commit_url) };
    case "wiki": {
      const title = text(event.title);
      const did = event.kind === "new" ? "started" : "edited";
      return { ...base, icon: "✎", text: `${text(event.user)} ${did} ${title}`, link: `${pickipedia}/wiki/${encodeURI(title.replace(/ /g, "_"))}` };
    }
    case "alarm":
      return { ...base, icon: "🚨", text: `${text(event.job)}: ${text(event.stage)} went ${text(event.state)}`, link: httpsOnly(event.url) };
    case "handoff": {
      const where = event.from_mood ? ` from #${text(event.from_mood)}` : event.to_mood ? ` to #${text(event.to_mood)}` : "";
      return { ...base, icon: "🤝", text: `${by || "someone"} carried "${text(event.about)}"${where}`, link: "" };
    }
    case "task":
      return { ...base, icon: "⏰", text: `${text(event.task)}: ${text(event.state)}${event.for ? `, for ${text(event.for)}` : ""}`, link: "" };
    case "release":
      return { ...base, icon: "🎞️", text: "a Release was pinned", link: event.cid ? `${pickipedia}/wiki/Release:${text(event.cid)}` : "" };
    default:
      return null;
  }
}

function clip(words: string): string {
  const letters = [...words.trim()];
  return letters.length <= LINE_CHARS ? letters.join("") : letters.slice(0, LINE_CHARS - 1).join("").trimEnd() + "…";
}

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const number = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
/** A link, if it's an ordinary web address; otherwise none. The panel makes these clickable. */
const httpsOnly = (value: unknown): string => (typeof value === "string" && /^https:\/\/\S+$/.test(value) ? value : "");
