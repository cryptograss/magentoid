import { hashOf } from "./rng";

/**
 * Who's who: the emergents and their colours, and what a guest may call themself.
 *
 * Someone signed in to magenta walks in under their own name, and the server
 * knows it's really them (server/tickets.ts). Anyone else is a guest, and a
 * guest types whatever name they like. So every guest's name is given a "~"
 * in front, which no guest can type and no signed-in name has: "justin",
 * typed by a stranger, comes out as "~justin".
 *
 * Marking only the names that are somebody's wasn't enough. "justin 2" is
 * nobody's name, and it's exactly what a second signed-in Justin is called;
 * "rе" with a Cyrillic "е" is nobody's either, and reads as "re". There's no
 * end to names that look like a name. Marking every guest makes the question
 * go away, wherever a name is shown: on a figure, on the map, in "put on by".
 */

/** The emergents of cryptograss, each in its own colour (the same ones magenta gives them). */
export const EMERGENTS: Record<string, number> = { magent: 0xff67fd, re: 0xff3c00, blu: 0x1976d2 };

/** The colour a traveller's cloak and name are drawn in: an emergent's own, or one made from the name. */
export function colourOf(name: string): number {
  const bare = name.replace(/^~/, "").toLowerCase();
  if (bare in EMERGENTS) return EMERGENTS[bare];
  return fromHue((hashOf(bare) % 360) / 360);
}

/** A soft colour at one place round the colour wheel (0 to 1). */
export function fromHue(hue: number, saturation = 0.55, lightness = 0.64): number {
  const a = saturation * Math.min(lightness, 1 - lightness);
  const part = (n: number) => {
    const k = (n + hue * 12) % 12;
    return Math.round(255 * (lightness - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (part(0) << 16) | (part(8) << 8) | part(4);
}

export const NAME_LENGTH = 20;

/** The mark at the front of every guest's name. It isn't among the characters a guest may type. */
export const GUEST = "~";

/**
 * The name a guest goes by: "~", then whatever they typed, trimmed, cut to
 * length and stripped of anything that isn't a letter, a digit or one of a
 * few marks. Nothing left means "~traveller".
 */
export function guestName(typed: unknown): string {
  const cleaned = (typeof typed === "string" ? typed : "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} ._'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_LENGTH)
    .trim();
  return `${GUEST}${cleaned || "traveller"}`;
}
