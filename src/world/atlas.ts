/**
 * The atlas: which caverns there are, and which tunnels join them.
 *
 * Nobody draws this map. magenta already keeps a list of its Moods, and the
 * atlas is worked out from that list: one cavern for each Mood, a grotto off
 * it for each of its threads, and a great cave in the middle (the Hollow)
 * that every Mood opens onto. Start a Mood in magenta and a tunnel to it
 * opens here within a couple of minutes.
 */

/** What the game needs to know about one Mood. The server fills this in from magenta (server/magenta.ts). */
export interface MoodSummary {
  slug: string;
  title: string;
  description: string;
  /** The Mood this one is a thread of, or null. */
  threadOf: string | null;
  archived: boolean;
  /** How many messages it holds. A cavern with more of them is bigger. */
  messages: number;
  /** The Ethereum block its first words were said at: magenta keeps time in blocks. */
  bornAtBlock: number | null;
  /** When something was last said there (an ISO time), and who said it. */
  lastAt: string | null;
  lastBy: string | null;
  /** How lively it has been lately, from 0 (cold) to 1. */
  warmth: number;
  people: string[];
}

/** The two caverns that aren't Moods. A Mood's name can't hold a "~", so these never collide with one. */
export const HOLLOW = "~hollow";
export const LANTERN = "~lantern";

export type CavernKind = "hollow" | "mood" | "theater";

/** A tunnel mouth: where it leads, and the words carved over it. */
export interface Exit {
  to: string;
  label: string;
}

export interface Cavern {
  /** The Mood's slug, or HOLLOW or LANTERN. */
  id: string;
  kind: CavernKind;
  title: string;
  /** The Mood whose talk is heard here, or null in the Hollow and the Magic Lantern. */
  mood: string | null;
  /** How far the walls are from the middle, roughly, in metres. */
  radius: number;
  /** The tunnels out, in order around the walls. For a Mood, the first is the way back. */
  exits: Exit[];
}

export interface Atlas {
  caverns: Record<string, Cavern>;
}

/** Every traveller's first cavern. */
export const START = HOLLOW;

/** How much wall each tunnel mouth needs to itself, in metres. */
const WALL_PER_EXIT = 8;

const HOLLOW_TITLE = "the Hollow";
const LANTERN_TITLE = "the Magic Lantern";

export function buildAtlas(moods: readonly MoodSummary[]): Atlas {
  const open = moods.filter((mood) => !mood.archived).sort((a, b) => a.slug.localeCompare(b.slug));
  const bySlug = new Map(open.map((mood) => [mood.slug, mood]));

  // A thread hangs off its Mood. One whose Mood is archived, or gone, opens onto the Hollow instead.
  const parentOf = (mood: MoodSummary) => (mood.threadOf && bySlug.has(mood.threadOf) ? mood.threadOf : HOLLOW);
  const childrenOf = (id: string) => open.filter((mood) => parentOf(mood) === id);

  const caverns: Record<string, Cavern> = {};

  const hollowExits: Exit[] = [
    { to: LANTERN, label: LANTERN_TITLE },
    ...childrenOf(HOLLOW).map((mood) => ({ to: mood.slug, label: moodTitle(mood) })),
  ];
  caverns[HOLLOW] = {
    id: HOLLOW,
    kind: "hollow",
    title: HOLLOW_TITLE,
    mood: null,
    radius: Math.max(26, roomFor(hollowExits.length)),
    exits: hollowExits,
  };

  caverns[LANTERN] = {
    id: LANTERN,
    kind: "theater",
    title: LANTERN_TITLE,
    mood: null,
    radius: 20,
    exits: [{ to: HOLLOW, label: HOLLOW_TITLE }],
  };

  for (const mood of open) {
    const parent = parentOf(mood);
    const back: Exit = { to: parent, label: parent === HOLLOW ? HOLLOW_TITLE : moodTitle(bySlug.get(parent)!) };
    const exits = [back, ...childrenOf(mood.slug).map((thread) => ({ to: thread.slug, label: moodTitle(thread) }))];
    // Ten times the messages adds the same few metres: #general doesn't swallow the map.
    const fromTalk = 12 + 2.4 * Math.log10(mood.messages + 10);
    caverns[mood.slug] = {
      id: mood.slug,
      kind: "mood",
      title: moodTitle(mood),
      mood: mood.slug,
      radius: Math.max(parent === HOLLOW ? fromTalk : fromTalk * 0.85, roomFor(exits.length)),
      exits,
    };
  }

  return { caverns };
}

/** A Mood's name as it's written over a tunnel: its title, with the # magenta gives it. */
export function moodTitle(mood: Pick<MoodSummary, "title" | "slug">): string {
  return `#${mood.title || mood.slug}`;
}

/** The radius whose walls are long enough for this many tunnel mouths. */
function roomFor(exits: number): number {
  return (exits * WALL_PER_EXIT) / (2 * Math.PI) + 2;
}
