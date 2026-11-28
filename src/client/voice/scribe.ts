import type { MagentaApi } from "../magenta";
import { Courier, type Report, type Time } from "./courier";
import { Segmenter } from "./segmenter";

/**
 * The scribe: what you say in the circle, recorded and written into the Mood.
 *
 * It records your own microphone, in your own browser, and nobody else's.
 * Each thing you say becomes a voice memo, posted to the cavern's Mood as
 * you, exactly as if you'd pressed the microphone on magenta's page: magenta
 * keeps the recording, its Scribe writes out the words, and the message
 * appears with both. So the emergents read a call as they read anything
 * else, a few seconds behind.
 *
 * A name said aloud is treated as magenta treats one typed. Signed in to
 * magenta with an SSH key, "Magent, ..." becomes a mention and wakes magent.
 * Signed in through PickiPedia it stays a name, and wakes nobody.
 *
 * Everyone in the circle does the same for themself, and together that's
 * the whole call on the record, each line under the name of who said it.
 *
 * Three parts, each doing one thing: the segmenter (segmenter.ts) decides
 * where one thing said ends, this cuts the recording there, and the courier
 * (courier.ts) gets each piece into the Mood, or says why it couldn't.
 */

export type { Report } from "./courier";

/** The formats a browser may record in, best first. magenta takes any of them. */
const FORMATS = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];

export class Scribe {
  /** The recording being made now. None before `start`, and none after `stop`. */
  private recorder: MediaRecorder | null = null;
  private readonly segmenter: Segmenter;
  private readonly courier: Courier;

  constructor(
    private readonly microphone: MediaStream,
    mood: string,
    magenta: Pick<MagentaApi, "memo" | "say">,
    report: (report: Report) => void,
    /** `kept`: the browser's tally of memos lately kept, shared by every scribe it starts (segmenter.ts). `time`: for the tests. */
    more: { kept?: number[]; time?: Time } = {},
  ) {
    this.segmenter = new Segmenter(performance.now(), undefined, more.kept);
    this.courier = new Courier(mood, magenta, report, more.time);
  }

  start() {
    this.record();
  }

  /**
   * Stop recording. Whatever was being said as it stopped still counts, and
   * what's already on its way to the Mood still goes: the courier carries on
   * after the circle is left. Call this before the microphone is turned off,
   * so the recorder can hand over what it holds.
   */
  stop() {
    if (this.recorder?.state === "recording") this.finish(this.recorder, this.segmenter.worthKeeping(), this.segmenter.length(performance.now()) / 1000);
    this.recorder = null;
  }

  /** Called many times a second by the call, with whether you're speaking right now. */
  hear(speaking: boolean, sliceMs: number) {
    if (!this.recorder) return;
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

  /** End one recording, and hand it to the courier if it's worth keeping. */
  private finish(recorder: MediaRecorder, keep: boolean, seconds: number) {
    const pieces: Blob[] = [];
    recorder.ondataavailable = (event) => {
      if (event.data.size) pieces.push(event.data);
    };
    recorder.onstop = () => {
      if (keep && pieces.length) this.courier.take(new Blob(pieces, { type: recorder.mimeType }), seconds);
    };
    recorder.stop();
  }
}
