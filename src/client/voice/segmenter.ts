/**
 * When to cut the recording of what you're saying into the next memo.
 *
 * In the circle, your browser records your own microphone the whole time, and
 * the record wants it in pieces: one memo for each thing you say, sent as soon
 * as you've said it. This decides where the pieces end.
 *
 * It only decides. It's told, many times a second, whether you're speaking
 * right now, and now and then it answers "keep that" or "drop that". The
 * recorder (scribe.ts) does the rest. Keeping the two apart is what lets this
 * be tested with no microphone.
 */

export const PACE = {
  /** A recording with no speech in it is dropped after this long (ms), so no memo starts with a long silence. */
  roll: 2500,
  /** This long without speaking (ms), and you've finished saying something. */
  pause: 1200,
  /** Less speech than this (ms) is a cough or a click, and is dropped. */
  least: 500,
  /** However long you go on, a memo is cut at this length (ms). */
  longest: 60_000,
  /** magenta takes six voice requests a minute from one browser. Five memos leaves one spare. */
  perMinute: 5,
};

export type Cut = "keep" | "drop" | null;

export class Segmenter {
  private began: number;
  private spoken = 0;
  private lastSpokeAt = 0;

  constructor(
    now: number,
    private readonly pace = PACE,
    /**
     * When each memo of the last minute was kept. magenta's pace is for the
     * browser, not for one circle, so the call hands every segmenter the same
     * tally: leave a circle and join again, or walk on into the next cavern's,
     * and the count carries over.
     */
    private readonly kept: number[] = [],
  ) {
    this.began = now;
  }

  /** How long the current recording has run, in milliseconds. */
  length(now: number): number {
    return now - this.began;
  }

  /** Is there enough speech in the current recording to be worth keeping, if it ended now? */
  worthKeeping(): boolean {
    return this.spoken >= this.pace.least;
  }

  /**
   * Hear one slice of sound. Answers "keep" or "drop" when the recording so
   * far should end and a new one begin, and null to carry on.
   */
  hear(now: number, speaking: boolean, sliceMs: number): Cut {
    if (speaking) {
      this.spoken += sliceMs;
      this.lastSpokeAt = now;
    }
    const length = now - this.began;
    if (this.spoken === 0) return length >= this.pace.roll ? this.cut(now, "drop") : null;

    const finished = now - this.lastSpokeAt >= this.pace.pause;
    if (finished && this.spoken < this.pace.least) return this.cut(now, "drop");

    // Five memos in the last minute, and the sixth waits: it stays open, gathering whatever
    // else you say, until there's room. It still can't grow for ever.
    while (this.kept.length && now - this.kept[0] >= 60_000) this.kept.shift();
    const room = this.kept.length < this.pace.perMinute;
    if ((room && (finished || length >= this.pace.longest)) || length >= this.pace.longest * 1.5) {
      this.kept.push(now);
      return this.cut(now, "keep");
    }
    return null;
  }

  private cut(now: number, verdict: Cut): Cut {
    this.began = now;
    this.spoken = 0;
    return verdict;
  }
}
