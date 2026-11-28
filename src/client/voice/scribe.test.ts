import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoText } from "../magenta";
import type { Report } from "./courier";
import { Scribe } from "./scribe";
import { PACE } from "./segmenter";
import { pretendMagenta, pretendTime, urlOf } from "./testing";

/**
 * The scribe with a pretend recorder under it: that what you say is cut
 * where you pause, that each piece is handed on to be written, and that
 * silence never is. (Where the cuts fall is the segmenter's business, with
 * tests of its own; what happens to a piece once it's handed on is the
 * courier's.)
 */

/** A browser's MediaRecorder, near enough: it gives up what it recorded a moment after it's stopped, as the real one does. */
class PretendRecorder {
  static made: PretendRecorder[] = [];
  static isTypeSupported = (type: string) => type === "audio/webm";
  state: "inactive" | "recording" = "inactive";
  readonly mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;

  constructor(
    readonly microphone: unknown,
    options?: { mimeType?: string },
  ) {
    this.mimeType = options?.mimeType ?? "";
    PretendRecorder.made.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    const n = PretendRecorder.made.indexOf(this) + 1;
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob([`recording ${n}`]) });
      this.onstop?.();
    });
  }
}

const SLICE = 50;
let now = 0;

beforeEach(() => {
  now = 1000;
  PretendRecorder.made = [];
  vi.stubGlobal("MediaRecorder", PretendRecorder);
  vi.spyOn(performance, "now").mockImplementation(() => now);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function scribeWith() {
  const pretend = pretendMagenta();
  const reports: Report[] = [];
  const microphone = { a: "microphone" } as unknown as MediaStream;
  const scribe = new Scribe(microphone, "ops", pretend.magenta, (report) => reports.push(report), { time: pretendTime().time });
  scribe.start();
  /** Let time pass, with the call telling the scribe every slice whether there's speech. */
  const pass = (ms: number, speaking: boolean) => {
    for (let passed = 0; passed < ms; passed += SLICE) {
      now += SLICE;
      scribe.hear(speaking, SLICE);
    }
  };
  return { ...pretend, scribe, reports, microphone, pass, say: (ms: number) => pass(ms, true), hush: (ms: number) => pass(ms, false) };
}

describe("the scribe", () => {
  it("cuts what you say where you pause, and hands each piece on to be written", async () => {
    const { say, hush, asked, stored, reports, microphone } = scribeWith();
    say(2000);
    hush(PACE.pause);
    await vi.waitFor(() => expect(reports).toHaveLength(1));
    // Recorded from the microphone it was given, in the first format the browser can make, at a bitrate fit for speech.
    expect(PretendRecorder.made[0].microphone).toBe(microphone);
    expect(PretendRecorder.made[0].mimeType).toBe("audio/webm");
    expect(stored).toHaveLength(1);
    expect(stored[0].mood).toBe("ops");
    expect(stored[0].recording.type).toBe("audio/webm");
    expect(await stored[0].recording.text()).toBe("recording 1");
    // As long as it really ran: the two seconds said, and the pause that ended it.
    expect(stored[0].seconds).toBeCloseTo((2000 + PACE.pause) / 1000, 1);
    expect(asked[1]).toBe(`say ${memoText(urlOf(1), stored[0].seconds)}`);
    expect(reports).toEqual([{ state: "posted", seconds: stored[0].seconds }]);
    // And it's recording again already, for whatever's said next.
    expect(PretendRecorder.made.map((recorder) => recorder.state)).toEqual(["inactive", "recording"]);

    say(1500);
    hush(PACE.pause);
    await vi.waitFor(() => expect(reports).toHaveLength(2));
    expect(await stored[1].recording.text()).toBe("recording 2");
  });

  it("sends nothing for silence, or for a cough", async () => {
    const { say, hush, asked } = scribeWith();
    hush(PACE.roll + SLICE);
    expect(PretendRecorder.made, "a long silence is dropped and a fresh recording begun, so no memo opens with one").toHaveLength(2);
    say(PACE.least - 2 * SLICE);
    hush(PACE.pause + SLICE);
    expect(PretendRecorder.made).toHaveLength(3);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual([]);
  });

  it("keeps what was being said when it's stopped, and nothing after", async () => {
    const { scribe, say, hush, asked, stored } = scribeWith();
    say(1000);
    scribe.stop();
    await vi.waitFor(() => expect(asked).toHaveLength(2));
    expect(stored[0].seconds).toBeCloseTo(1, 1);
    // Stopped is stopped. Something said and finished after it (which would have been a memo) makes no
    // recording and sends nothing, and stopping twice sends nothing twice.
    say(1000);
    hush(PACE.pause + SLICE);
    scribe.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(PretendRecorder.made).toHaveLength(1);
    expect(asked).toHaveLength(2);
  });

  it("drops a cough that was all there was when it's stopped", async () => {
    const { scribe, say, asked } = scribeWith();
    say(PACE.least - 2 * SLICE);
    scribe.stop();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(asked).toEqual([]);
  });
});
