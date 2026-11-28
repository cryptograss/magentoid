import { HOLLOW, buildAtlas, type Atlas, type MoodSummary } from "../world/atlas";
import { EMERGENTS } from "../world/people";
import type { Happening, Line, LiveMood, Magenta, Seen, Todo } from "./magenta";

/**
 * The keeper: one listener for the whole server, so magenta is asked each
 * thing once however many caverns and travellers want to know it.
 *
 * It keeps three things fresh:
 *
 * - **the atlas**, from magenta's list of Moods, every couple of minutes;
 * - **what each Mood is doing this second** (who's typing, which emergents
 *   are at work), from one small request every few seconds. magenta answers
 *   that one from memory, for every Mood at once;
 * - **what's been said** in each cavern that has somebody in it. Reading a
 *   Mood's talk is the heavy request (a second or more of magenta's time), so
 *   it's only made when the small request shows something new was said there.
 *
 * With nobody in any cavern it asks nothing at all.
 */

/** The "bunch of recent information" a cavern shows beside its talk. */
export interface Lately {
  title: string;
  description: string;
  messages: number;
  bornAtBlock: number | null;
  people: string[];
  threads: { id: string; title: string }[];
  /** Who has spoken here, newest first. */
  seen: Seen[];
  todo: Todo[];
  /** Newest first. */
  happenings: Happening[];
}

/** What a cavern is told when something changes. Only the parts that changed are there. */
export interface News {
  lines?: Line[];
  lately?: Lately;
  live?: LiveMood;
}

type Listener = (news: News) => void;

/** How many lines of talk a cavern keeps. */
export const LINES_KEPT = 60;
/** Fewer lines than this on the first page, and the page before is fetched too. */
const LINES_WANTED = 10;
const HAPPENINGS_KEPT = 10;
/** The most magenta gives in one page: everything counts towards it, an emergent's every step included. */
const PAGE = 400;

interface Feed {
  lines: Line[];
  happenings: Happening[];
  seen: Seen[];
  todo: Todo[];
  /** The `said` time these lines are good up to (see LiveMood). */
  said: string | null;
  extrasAt: number;
}

/** A cavern nobody has looked at for this long is read afresh, not caught up: catching up on days of talk is a huge answer. */
const STALE_AFTER = 10 * 60_000;

const QUIET: LiveMood = { said: null, busy: [], typing: [], recording: [] };

export class Keeper {
  atlas: Atlas = buildAtlas([]);
  moods = new Map<string, MoodSummary>();
  /** Every name that belongs to somebody, in lower case: what a guest can't call themself. */
  taken = new Set<string>(Object.keys(EMERGENTS));
  live: Record<string, LiveMood> = {};
  block: number | null = null;

  private listeners = new Map<string, Set<Listener>>();
  private feeds = new Map<string, Promise<Feed>>();
  private lookedAt = new Map<string, number>();
  private told = new Map<string, string>();
  private loaded: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private atlasAt = 0;
  private blockAt = 0;
  private complained = new Map<string, number>();

  constructor(
    private readonly magenta: Magenta,
    /** How often to look (milliseconds). Tests call `tick()` themselves instead. */
    private readonly every = { live: 3000, atlas: 120_000, extras: 120_000, block: 24_000 },
  ) {}

  /** Resolves once the atlas has been read for the first time. */
  ready(): Promise<void> {
    this.loaded ??= this.readAtlas().catch((error) => {
      this.loaded = null; // so the next traveller to arrive tries again
      throw error;
    });
    return this.loaded;
  }

  /** The atlas, read again first if it's gone stale: with nobody in any cavern, nothing else keeps it fresh. */
  async freshAtlas(): Promise<Atlas> {
    await this.ready();
    if (Date.now() - this.atlasAt > this.every.atlas) {
      this.atlasAt = Date.now(); // so a crowd arriving together asks once
      await this.attempt("the list of Moods", () => this.readAtlas());
    }
    return this.atlas;
  }

  /** Start telling `listener` what changes in a cavern. Returns the way to stop. */
  watch(cavern: string, listener: Listener): () => void {
    if (!this.listeners.has(cavern)) this.listeners.set(cavern, new Set());
    this.listeners.get(cavern)!.add(listener);
    this.timer ??= setInterval(() => void this.tick(), this.every.live);
    return () => {
      const listening = this.listeners.get(cavern);
      listening?.delete(listener);
      if (listening?.size === 0) this.listeners.delete(cavern);
      if (this.listeners.size === 0 && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    };
  }

  /** Everything a traveller is shown on walking in: the talk so far, and the rest. */
  async backlog(cavern: string): Promise<News> {
    const feed = await this.feedOf(cavern);
    return { lines: feed.lines, lately: this.latelyOf(cavern, feed), live: this.live[cavern] ?? QUIET };
  }

  /** One look round: what's live everywhere, then whatever that shows is new. */
  async tick(now = Date.now()): Promise<void> {
    if (this.ticking) return; // a slow magenta is never asked twice at once
    this.ticking = true;
    try {
      if (now - this.atlasAt > this.every.atlas) await this.attempt("the list of Moods", () => this.readAtlas(now));
      if (now - this.blockAt > this.every.block) {
        this.blockAt = now;
        await this.attempt("the block height", async () => {
          this.block = (await this.magenta.block()) ?? this.block;
        });
      }
      await this.attempt("what's live", async () => {
        this.live = await this.magenta.live();
      });
      await Promise.all([...this.listeners.keys()].map((cavern) => this.attempt(`#${cavern}`, () => this.lookAt(cavern, now))));
    } finally {
      this.ticking = false;
    }
  }

  private async lookAt(cavern: string, now: number) {
    const feed = await this.feedOf(cavern);
    this.lookedAt.set(cavern, Date.now());
    const news: News = {};
    const said = this.saidIn(cavern);
    const extrasDue = now - feed.extrasAt > this.every.extras;

    if (said !== feed.said || extrasDue) {
      const fresh = await this.read(cavern, feed);
      feed.said = said;
      if (fresh.length) news.lines = fresh;
    }
    if (extrasDue) await this.readExtras(cavern, feed, now);

    // "Lately" and "live" are told only when they differ from what was last told.
    const lately = this.latelyOf(cavern, feed);
    if (this.changed(`lately:${cavern}`, lately)) news.lately = lately;
    const live = this.live[cavern] ?? QUIET;
    if (this.changed(`live:${cavern}`, live)) news.live = live;

    if (Object.keys(news).length) for (const listener of this.listeners.get(cavern) ?? []) listener(news);
  }

  /** When something was last said in a cavern's Mood. The Hollow hears every Mood, so for it: anywhere. */
  private saidIn(cavern: string): string | null {
    if (cavern !== HOLLOW) return this.live[cavern]?.said ?? null;
    return Object.values(this.live).reduce<string | null>((latest, mood) => (mood.said && (!latest || mood.said > latest) ? mood.said : latest), null);
  }

  private feedOf(cavern: string): Promise<Feed> {
    let feed = this.feeds.get(cavern);
    if (!feed || Date.now() - (this.lookedAt.get(cavern) ?? 0) > STALE_AFTER) {
      this.lookedAt.set(cavern, Date.now());
      feed = this.firstRead(cavern).catch((error) => {
        this.feeds.delete(cavern); // try again for whoever comes next
        throw error;
      });
      this.feeds.set(cavern, feed);
    }
    return feed;
  }

  private async firstRead(cavern: string): Promise<Feed> {
    const feed: Feed = { lines: [], happenings: [], seen: [], todo: [], said: this.saidIn(cavern), extrasAt: 0 };
    const mood = this.atlas.caverns[cavern]?.mood;
    if (mood) {
      let page = await this.magenta.turns(mood, { limit: PAGE });
      feed.lines = page.lines;
      this.noteHappenings(feed, page.happenings);
      // A Mood where an emergent has been hard at work can have a whole page of its steps
      // and hardly a word said. Then the page before is worth one more ask.
      if (feed.lines.length < LINES_WANTED && page.hasEarlier && page.earliest) {
        page = await this.magenta.turns(mood, { before: page.earliest, limit: PAGE });
        feed.lines = [...page.lines, ...feed.lines];
        this.noteHappenings(feed, page.happenings);
      }
      feed.lines = feed.lines.slice(-LINES_KEPT);
      await this.readExtras(cavern, feed, Date.now());
    } else if (cavern === HOLLOW) {
      feed.lines = (await this.magenta.recent()).slice(-LINES_KEPT);
    }
    return feed;
  }

  /** Fetch what's been said since the newest line we have. Returns only lines not seen before. */
  private async read(cavern: string, feed: Feed): Promise<Line[]> {
    const mood = this.atlas.caverns[cavern]?.mood;
    let lines: Line[] = [];
    if (mood) {
      const newest = feed.lines.at(-1)?.id;
      const page = await this.magenta.turns(mood, newest ? { after: newest } : { limit: 60 });
      lines = page.lines;
      this.noteHappenings(feed, page.happenings);
    } else if (cavern === HOLLOW) {
      lines = await this.magenta.recent();
    }
    const known = new Set(feed.lines.map((line) => line.id));
    const fresh = lines.filter((line) => !known.has(line.id));
    feed.lines = [...feed.lines, ...fresh].slice(-LINES_KEPT);
    return fresh;
  }

  private async readExtras(cavern: string, feed: Feed, now: number) {
    feed.extrasAt = now;
    const mood = this.atlas.caverns[cavern]?.mood;
    if (!mood) return;
    await this.attempt(`#${cavern}'s to-do list`, async () => {
      feed.todo = await this.magenta.todo(mood);
    });
    await this.attempt(`who's been in #${cavern}`, async () => {
      feed.seen = await this.magenta.seen(mood);
    });
  }

  private noteHappenings(feed: Feed, more: Happening[]) {
    const known = new Set(feed.happenings.map((happening) => happening.id));
    feed.happenings = [...feed.happenings, ...more.filter((happening) => !known.has(happening.id))]
      .sort((a, b) => (a.at < b.at ? 1 : -1))
      .slice(0, HAPPENINGS_KEPT);
  }

  private latelyOf(cavern: string, feed: Feed): Lately | undefined {
    const mood = this.moods.get(cavern);
    if (!mood) return undefined;
    return {
      title: mood.title,
      description: mood.description,
      messages: mood.messages,
      bornAtBlock: mood.bornAtBlock,
      people: mood.people,
      threads: (this.atlas.caverns[cavern]?.exits ?? []).slice(1).map((exit) => ({ id: exit.to, title: exit.label })),
      seen: feed.seen,
      todo: feed.todo,
      happenings: feed.happenings,
    };
  }

  private async readAtlas(now = Date.now()) {
    const { moods, names } = await this.magenta.moods();
    this.atlasAt = now;
    this.moods = new Map(moods.map((mood) => [mood.slug, mood]));
    this.atlas = buildAtlas(moods);
    this.taken = new Set([...Object.keys(EMERGENTS), ...names.map((name) => name.toLowerCase())]);
  }

  private changed(key: string, value: unknown): boolean {
    const now = JSON.stringify(value ?? null);
    if (this.told.get(key) === now) return false;
    this.told.set(key, now);
    return true;
  }

  /** Try something that asks magenta. If magenta's down the game carries on, and says so once a minute, not every tick. */
  private async attempt(what: string, ask: () => Promise<void>) {
    try {
      await ask();
    } catch (error) {
      const last = this.complained.get(what) ?? 0;
      if (Date.now() - last > 60_000) {
        this.complained.set(what, Date.now());
        console.warn(`couldn't read ${what}:`, (error as Error).message);
      }
    }
  }
}
