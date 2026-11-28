import { Refused, lostText, memoText, type MagentaApi } from "../magenta";

/**
 * The courier: carries each thing you said from your browser into the Mood,
 * and never loses one without saying so.
 *
 * The scribe (scribe.ts) records; this carries. Recordings go oldest first
 * and one at a time, so the Mood reads in the order things were said. Each
 * takes two steps: store the recording with magenta (`memo`), then post the
 * message that links to it (`say`), which magenta adds the words to.
 *
 * What it does when magenta says no is the part worth reading. The rule of a
 * Mood's cavern is that nothing is said there off the record, so "no" can
 * never mean "carry on talking and hope":
 *
 * - **A recording is stored once.** Once magenta has it, only the `say` is
 *   tried again. (Each upload uses one of the six voice requests magenta
 *   allows a browser each minute, so uploading again to mend a failed `say`
 *   starves the memos behind it.)
 * - **Stored, but magenta won't transcribe it.** When voice has spent its
 *   budget for the day, magenta keeps the recording and answers 429 with its
 *   address. It's posted without words, saying why, in the form magenta uses
 *   for a memo it couldn't hear, so its page offers "hear it again" later.
 * - **"Slow down", or no answer at all** (magenta restarting, the network).
 *   It waits and tries again, for as long as it takes: nothing is dropped for
 *   want of patience. If one recording has waited three minutes, the
 *   microphone goes off, so no more piles up unwritten behind it.
 * - **magenta won't take this recording** (it can't read it, voice isn't set
 *   up). A line is left in the Mood where it would have been, saying that
 *   something was said and wasn't written down. The microphone goes off,
 *   since the next would go the same way.
 * - **Signed out, not allowed, the Mood gone, magenta locked.** Nothing more
 *   can be written from this browser. The microphone goes off, and what was
 *   waiting is given up, each piece told to the speaker.
 *
 * It only decides and carries. Turning the microphone off is the call's job
 * (call.ts), when this says "stopped".
 */

export type Report =
  /** Written into the Mood. With `unheard`, as a recording only: that's why it has no words. */
  | { state: "posted"; seconds: number; unheard?: string }
  /** Not written yet. It will be tried again. */
  | { state: "waiting"; why: string }
  /** One thing that was said won't be written. `noted`: the Mood has a line saying so. */
  | { state: "lost"; seconds: number; why: string; noted: boolean }
  /** What's said from here on couldn't be written, so the microphone must go off. Said once. */
  | { state: "stopped"; why: string };

/** The clock the courier waits by. The tests hand in one that doesn't make them wait. */
export interface Time {
  now(): number;
  sleep(ms: number): Promise<void>;
}

const REAL_TIME: Time = {
  now: () => performance.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

/** How long one recording may go unwritten before the microphone is turned off (ms). */
export const PATIENCE = 180_000;
/** The wait after "slow down" (ms). magenta counts by the minute of its own clock, so the next minute lets it in. */
export const AFTER_SLOW = 10_000;
/** The wait when magenta isn't answering (ms): this much longer each try, up to LONGEST_WAIT. */
export const AFTER_NOTHING = 5_000;
export const LONGEST_WAIT = 30_000;

interface Waiting {
  recording: Blob;
  seconds: number;
  /** Where magenta keeps it, once it does. From then on it's never uploaded again. */
  url?: string;
  /** Why magenta won't transcribe it, if it won't. */
  unheard?: string;
  /** When it was first refused. */
  since?: number;
}

type Trouble = { kind: "shut" | "refused" | "slow" | "away"; why: string };

export class Courier {
  private queue: Waiting[] = [];
  private carrying = false;
  /** Whether what's said now could still be written. Once false it stays false: joining the circle again makes a new courier. */
  private open = true;
  /** Why nothing can be written from this browser any more, once that's so. */
  private shut: string | null = null;

  constructor(
    private readonly mood: string,
    private readonly magenta: Pick<MagentaApi, "memo" | "say">,
    private readonly report: (report: Report) => void,
    private readonly time: Time = REAL_TIME,
  ) {}

  /** How many things said are still on their way to the Mood. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Take something that was said, to be written into the Mood after everything taken before it. */
  take(recording: Blob, seconds: number) {
    if (this.shut !== null) return this.tell({ state: "lost", seconds, why: this.shut, noted: false });
    this.queue.push({ recording, seconds });
    void this.carryAll();
  }

  private async carryAll() {
    if (this.carrying) return;
    this.carrying = true;
    try {
      while (this.queue.length) {
        if ((await this.carry(this.queue[0])) === "shut") return;
        this.queue.shift();
      }
    } finally {
      this.carrying = false;
    }
  }

  /** See one recording into the Mood, however long it takes. "shut": nothing can be written any more, and the queue has been emptied. */
  private async carry(item: Waiting): Promise<"done" | "shut"> {
    for (let tries = 1; ; tries++) {
      try {
        if (!item.url) Object.assign(item, await this.store(item));
        await this.magenta.say(this.mood, memoText(item.url!, item.seconds, item.unheard));
        this.tell({ state: "posted", seconds: item.seconds, unheard: item.unheard });
        return "done";
      } catch (error) {
        const trouble = troubleOf(error, this.mood);
        if (trouble.kind === "shut") return this.close(trouble.why);
        if (trouble.kind === "refused") {
          this.stop(trouble.why);
          await this.lose(item, trouble.why);
          return "done";
        }
        // "Slow down", or no answer: it waits. Past patience, the microphone goes off, and it still waits.
        item.since ??= this.time.now();
        if (this.time.now() - item.since >= PATIENCE) this.stop(`magenta hasn't taken what you said for ${Math.round(PATIENCE / 60_000)} minutes (${trouble.why})`);
        this.tell({ state: "waiting", why: trouble.why });
        await this.time.sleep(trouble.kind === "slow" ? AFTER_SLOW : Math.min(AFTER_NOTHING * tries, LONGEST_WAIT));
      }
    }
  }

  /** Store a recording with magenta. A refusal that says where the recording is kept is a "stored" all the same. */
  private async store(item: Waiting): Promise<{ url: string; unheard?: string }> {
    try {
      return { url: await this.magenta.memo(this.mood, item.recording, item.seconds) };
    } catch (error) {
      if (error instanceof Refused && typeof error.said.url === "string" && error.said.url) return { url: error.said.url, unheard: error.message };
      throw error;
    }
  }

  /** One thing said won't be written. Leave a line in the Mood where it would have been, if magenta will take that much. */
  private async lose(item: Waiting, why: string) {
    const noted = await this.magenta.say(this.mood, lostText(item.seconds, why)).then(
      () => true,
      () => false,
    );
    this.tell({ state: "lost", seconds: item.seconds, why, noted });
  }

  /** Nothing more can be written from this browser. Give up what's waiting, and say so for each piece. */
  private close(why: string): "shut" {
    this.shut = why;
    this.stop(why);
    for (const lost of this.queue.splice(0)) this.tell({ state: "lost", seconds: lost.seconds, why, noted: false });
    return "shut";
  }

  private stop(why: string) {
    if (!this.open) return;
    this.open = false;
    this.tell({ state: "stopped", why });
  }

  /** A listener that throws mustn't stop the carrying: a recording posted and then "retried" would be posted twice. */
  private tell(report: Report) {
    try {
      this.report(report);
    } catch (error) {
      console.warn("the courier's report wasn't heard:", error);
    }
  }
}

/** What kind of "no" this is, which decides what's done about it. */
function troubleOf(error: unknown, mood: string): Trouble {
  // No answer at all: the network, or magenta not there to refuse.
  if (!(error instanceof Refused)) return { kind: "away", why: "magenta isn't answering" };
  const { status } = error;
  const said = error.explained ? `magenta said "${error.message}"` : error.message;
  if (status === 401) return { kind: "shut", why: "you're no longer signed in to magenta" };
  if (status === 404) return { kind: "shut", why: `magenta has no #${mood} to write in` };
  // Not allowed, or every Mood locked (magenta's scram): waiting won't change it.
  if (status === 403 || status === 423) return { kind: "shut", why: said };
  // (A 429 that came with the memo's address never gets here: store() took it as stored.)
  if (status === 429) return { kind: "slow", why: said };
  // A timeout, or an error with no word from magenta itself: something in front of it answered, or it fell over. It may be back.
  if (status === 408 || (status >= 500 && !error.explained)) return { kind: "away", why: "magenta isn't answering" };
  return { kind: "refused", why: said };
}
