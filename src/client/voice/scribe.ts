import { MagentaApi, Refused, memoText } from "../magenta";
import { Segmenter } from "./segmenter";

/**
 * The scribe: what you say in the circle, recorded and written into the Mood.
 *
 * It records your own microphone, in your own browser, and nobody else's.
 * Each thing you say becomes a voice memo, posted to the cavern's Mood as
 * you, exactly as if you'd pressed the microphone on magenta's page: magenta
 * keeps the recording, its Scribe writes out the words, and the message
 * appears with both. So the emergents read a call as they read anything
 * else, a few seconds behind, and "Magent, ..." said aloud wakes magent.
 *
 * Everyone in the circle does the same for themself, and together that's
 * the whole call on the record, each line under the name of who said it.
 */

export type ScribeReport = { state: "posted"; seconds: number } | { state: "waiting"; why: string } | { state: "stopped"; why: string };

/** The formats a browser may record in, best first. magenta takes any of them. */
const FORMATS = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
/** How many times one memo is offered to magenta before it's given up on. */
const TRIES = 8;

export class Scribe {
  private recorder: MediaRecorder | null = null;
  private segmenter = new Segmenter(performance.now());
  private queue: { recording: Blob; seconds: number }[] = [];
  private sending = false;
  private stopped = false;

  constructor(
    private readonly microphone: MediaStream,
    private readonly mood: string,
    private readonly magenta: MagentaApi,
    private readonly report: (report: ScribeReport) => void,
  ) {}

  start() {
    this.record();
  }

  stop() {
    this.stopped = true;
    // Whatever was being said as they left still counts.
    if (this.recorder?.state === "recording") this.finish(this.recorder, this.segmenter.worthKeeping(), this.segmenter.length(performance.now()) / 1000);
    this.recorder = null;
  }

  /** Called many times a second by the call, with whether you're speaking right now. */
  hear(speaking: boolean, sliceMs: number) {
    if (this.stopped || !this.recorder) return;
    const now = performance.now();
    const seconds = this.segmenter.length(now) / 1000;
    const cut = this.segmenter.hear(now, speaking, sliceMs);
    if (!cut) return;
    this.finish(this.recorder, cut === "keep", seconds);
    this.record();
  }

  private record() {
    const format = FORMATS.find((type) => MediaRecorder.isTypeSupported(type));
    this.recorder = new MediaRecorder(this.microphone, format ? { mimeType: format, audioBitsPerSecond: 32_000 } : undefined);
    this.recorder.start();
  }

  private finish(recorder: MediaRecorder, keep: boolean, seconds = 0) {
    const pieces: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) pieces.push(event.data);
    };
    recorder.onstop = () => {
      if (!keep || pieces.length === 0) return;
      this.queue.push({ recording: new Blob(pieces, { type: recorder.mimeType }), seconds });
      void this.send();
    };
    recorder.stop();
  }

  /** Post what's waiting, oldest first, one at a time, so the Mood reads in the order it was said. */
  private async send() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length) {
        const { recording, seconds } = this.queue[0];
        const posted = await this.post(recording, seconds);
        if (posted === "give up") return;
        this.queue.shift();
      }
    } finally {
      this.sending = false;
    }
  }

  private async post(recording: Blob, seconds: number): Promise<"done" | "give up"> {
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      try {
        const url = await this.magenta.memo(this.mood, recording, seconds);
        await this.magenta.say(this.mood, memoText(url, seconds));
        this.report({ state: "posted", seconds });
        return "done";
      } catch (error) {
        const status = error instanceof Refused ? error.status : 0;
        const why = (error as Error).message;
        // Signed out, or not allowed: no later try will go better. Everything waiting is dropped, and they're told.
        if (status === 401 || status === 403) {
          this.queue.length = 0;
          this.stopped = true;
          this.report({ state: "stopped", why: status === 401 ? "you're no longer signed in to magenta" : why });
          return "give up";
        }
        // A recording magenta can't read will never be readable. Let it go, and carry on with the next.
        if (status === 400 || status === 413) {
          this.report({ state: "waiting", why });
          return "done";
        }
        // "Slow down", a full budget, magenta restarting, the network: worth another try shortly.
        this.report({ state: "waiting", why });
        await new Promise((resolve) => setTimeout(resolve, status === 429 ? 10_000 : 5_000 * attempt));
      }
    }
    return "done"; // it was tried for minutes. Drop this one so the rest aren't held up behind it.
  }
}
