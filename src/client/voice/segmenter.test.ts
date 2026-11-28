import { describe, expect, it } from "vitest";
import { PACE, Segmenter, type Cut } from "./segmenter";

const SLICE = 50;

/** Play a script of sound through a segmenter: [how long in ms, speaking or not], one after another. */
function play(segmenter: Segmenter, script: [number, boolean][], from = 0) {
  const cuts: { at: number; cut: Cut }[] = [];
  let now = from;
  for (const [length, speaking] of script) {
    for (let done = 0; done < length; done += SLICE) {
      now += SLICE;
      const cut = segmenter.hear(now, speaking, SLICE);
      if (cut) cuts.push({ at: now - from, cut });
    }
  }
  return { cuts, now };
}

describe("cutting what's said into memos", () => {
  it("keeps one memo for each thing said, as soon as it's been said", () => {
    const { cuts } = play(new Segmenter(0), [
      [400, false],
      [3000, true],
      [2000, false],
    ]);
    expect(cuts[0]).toEqual({ at: 400 + 3000 + PACE.pause, cut: "keep" });
  });

  it("drops silence, so no memo opens with more than a moment of it", () => {
    const { cuts } = play(new Segmenter(0), [[10_000, false]]);
    expect(cuts.map((c) => c.cut)).toEqual(["drop", "drop", "drop", "drop"]);
    expect(cuts[0].at).toBe(PACE.roll);
  });

  it("drops a cough", () => {
    const { cuts } = play(new Segmenter(0), [
      [1000, false],
      [200, true],
      [3000, false],
    ]);
    expect(cuts[0]).toEqual({ at: 1000 + 200 + PACE.pause, cut: "drop" });
    expect(cuts.some((c) => c.cut === "keep")).toBe(false);
  });

  it("doesn't cut in the middle of a breath", () => {
    const { cuts } = play(new Segmenter(0), [
      [2000, true],
      [800, false],
      [2000, true],
      [1500, false],
    ]);
    expect(cuts).toEqual([{ at: 2000 + 800 + 2000 + PACE.pause, cut: "keep" }]);
  });

  it("cuts a long speech at a minute, and carries straight on", () => {
    const { cuts } = play(new Segmenter(0), [
      [100_000, true],
      [2000, false],
    ]);
    expect(cuts.map((c) => c.cut)).toEqual(["keep", "keep"]);
    expect(cuts[0].at).toBe(PACE.longest);
  });

  it("holds the sixth memo of a minute until magenta will take it", () => {
    const quick: [number, boolean][] = Array.from({ length: 6 }, () => [[1000, true], [1500, false]] as [number, boolean][]).flat();
    const segmenter = new Segmenter(0);
    const first = play(segmenter, quick);
    expect(first.cuts.filter((c) => c.cut === "keep"), "five go at once").toHaveLength(PACE.perMinute);
    expect(first.now).toBeLessThan(20_000);

    // The sixth is still open. Once the first is a minute old, it goes, with everything said since.
    const later = play(segmenter, [[60_000, false]], first.now);
    const kept = later.cuts.filter((c) => c.cut === "keep");
    expect(kept).toHaveLength(1);
    expect(first.now + kept[0].at).toBeGreaterThanOrEqual(60_000 + 1000 + PACE.pause);
    expect(first.now + kept[0].at).toBeLessThan(63_000);
  });

  it("keeps to the pace from one circle to the next: a new segmenter with the same tally still holds the sixth", () => {
    const tally: number[] = [];
    const five = Array.from({ length: 5 }, () => [[1000, true], [1500, false]] as [number, boolean][]).flat();
    const first = play(new Segmenter(0, PACE, tally), five);
    expect(first.cuts.filter((c) => c.cut === "keep")).toHaveLength(PACE.perMinute);

    // Out of that circle and into the next cavern's: a new scribe and a new segmenter, in the same browser.
    const sixth: [number, boolean][] = [[1000, true], [3000, false]];
    const next = play(new Segmenter(first.now, PACE, tally), sixth, first.now);
    expect(next.cuts.filter((c) => c.cut === "keep"), "the sixth waits, as it would have in the first circle").toHaveLength(0);
    // One that knew nothing of the first five would send it straight off, and magenta would say "slow down".
    const forgetful = play(new Segmenter(first.now), sixth, first.now);
    expect(forgetful.cuts.filter((c) => c.cut === "keep")).toHaveLength(1);
  });

  it("never lets one memo grow past a minute and a half, pace or no pace", () => {
    const segmenter = new Segmenter(0);
    const first = play(segmenter, Array.from({ length: 5 }, () => [[1000, true], [1500, false]] as [number, boolean][]).flat());
    const { cuts } = play(segmenter, [[95_000, true]], first.now);
    expect(cuts.filter((c) => c.cut === "keep").length).toBeGreaterThanOrEqual(1);
    expect(cuts[0].at).toBeLessThanOrEqual(PACE.longest * 1.5);
  });
});
