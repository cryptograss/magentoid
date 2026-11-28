import { hashOf } from "./rng";

/**
 * Who's who: the emergents and their colours, and what a guest may call themself.
 *
 * Someone signed in to magenta walks in under their own name, and the server
 * knows it's really them (server/tickets.ts). Anyone else is a guest, and a
 * guest types whatever name they like. So a guest can't have a name that
 * already belongs to somebody: "justin", typed by a stranger, comes out as "~justin".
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

/**
 * The name a guest goes by. Whatever they typed is trimmed, cut to length and
 * stripped of anything that isn't a letter, a digit or one of a few marks;
 * nothing left means "traveller". A name somebody already owns gets a "~" in front.
 */
export function guestName(typed: unknown, taken: ReadonlySet<string>): string {
  const cleaned = (typeof typed === "string" ? typed : "")
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} ._'-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NAME_LENGTH)
    .trim();
  const name = cleaned || "traveller";
  return taken.has(name.toLowerCase()) ? `~${name}` : name;
}
