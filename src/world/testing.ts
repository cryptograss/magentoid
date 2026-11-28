import type { MoodSummary } from "./atlas";

/** A Mood for a test: only its name matters unless the test says otherwise. A dot in the name makes it a thread. */
export function mood(slug: string, more: Partial<MoodSummary> = {}): MoodSummary {
  return {
    slug,
    title: slug.split(".").pop()!,
    description: "",
    threadOf: slug.includes(".") ? slug.split(".")[0] : null,
    archived: false,
    messages: 100,
    bornAtBlock: 26_000_000,
    lastAt: null,
    lastBy: null,
    warmth: 0,
    people: [],
    ...more,
  };
}
