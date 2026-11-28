import { Refused, type MagentaApi } from "../magenta";
import type { Time } from "./courier";

/**
 * For the tests of the scribe and the courier: a magenta that answers from a
 * script, and a clock that doesn't make anyone wait.
 */

/** What magenta does with one request: an error to refuse it with, or nothing, to take it. */
export type Answer = Error | "ok";

/** magenta's "no", as its real answers come: a status, and (when it explains itself) a body with its reason and anything else. */
export function no(status: number, error?: string, more: Record<string, unknown> = {}): Refused {
  return new Refused(status, error ?? `magenta said ${status}`, error === undefined ? {} : { error, ...more });
}

/** What a browser's fetch throws when nothing answers at all. */
export const nothing = () => new TypeError("Failed to fetch");

/**
 * A magenta that answers each `memo` and each `say` with the next line of its
 * script, and takes everything once the script runs out. Every request made
 * of it is kept, in order, for the test to read back.
 */
export function pretendMagenta(script: { memo?: Answer[]; say?: Answer[] } = {}) {
  const memo = [...(script.memo ?? [])];
  const say = [...(script.say ?? [])];
  /** Everything asked, in the order it was asked: "memo 3.0" or "say <text>". */
  const asked: string[] = [];
  const stored: { mood: string; recording: Blob; seconds: number }[] = [];
  const said: { mood: string; text: string }[] = [];
  const answer = (next: Answer | undefined) => {
    if (next instanceof Error) throw next;
  };
  const magenta: Pick<MagentaApi, "memo" | "say"> = {
    async memo(mood, recording, seconds) {
      asked.push(`memo ${seconds.toFixed(1)}`);
      answer(memo.shift());
      stored.push({ mood, recording, seconds });
      return urlOf(stored.length);
    },
    async say(mood, text) {
      asked.push(`say ${text}`);
      answer(say.shift());
      said.push({ mood, text });
    },
  };
  return { magenta, asked, stored, said };
}

/** Where the pretend magenta keeps its nth recording: an address of the shape the real one gives. */
export const urlOf = (n: number) => `/moods/media/${n.toString(16).padStart(64, "0")}.webm`;

/** A clock that jumps ahead instead of waiting, and remembers each wait it was asked for. */
export function pretendTime() {
  const waits: number[] = [];
  let at = 0;
  const time: Time = {
    now: () => at,
    sleep: async (ms) => {
      waits.push(ms);
      at += ms;
    },
  };
  return { time, waits, now: () => at };
}
