import { describe, expect, it, vi } from "vitest";
import { lostText, memoText } from "../magenta";
import { AFTER_NOTHING, AFTER_SLOW, Courier, LONGEST_WAIT, PATIENCE, type Report } from "./courier";
import { no, nothing, pretendMagenta, pretendTime, urlOf, type Answer } from "./testing";

/**
 * What the courier promises: everything said reaches the Mood, or the Mood
 * and the speaker are told that it didn't, and nobody goes on speaking into
 * a record that isn't being kept.
 *
 * magenta's answers here are the ones it really gives. They were read from
 * its code (views_auth.api_memo and api_say, services/voice.py, at magenta
 * 732178a) and checked by running that code: the same recording uploaded
 * twice, voice's budget spent, signed out, a recording it can't read.
 */

const SPENT = "voice has spent its $10.00 for today; it starts again at midnight UTC";
const UNREADABLE = "not a recording this understands (WebM, Ogg, MP4, MP3 or WAV)";
const recording = (words = "something said") => new Blob([words], { type: "audio/webm" });

/** A courier for #ops with a scripted magenta behind it, and everything it reported. */
function courierWith(script: { memo?: Answer[]; say?: Answer[] } = {}) {
  const pretend = pretendMagenta(script);
  const clock = pretendTime();
  const reports: Report[] = [];
  const courier = new Courier("ops", pretend.magenta, (report) => reports.push(report), clock.time);
  /** Wait until everything taken so far has been dealt with, one way or another. */
  const settled = () => vi.waitFor(() => expect(courier.waiting).toBe(0));
  const states = () => reports.map((report) => report.state);
  return { ...pretend, ...clock, courier, reports, states, settled };
}

describe("the courier, when magenta takes everything", () => {
  it("stores each recording and posts its link, one at a time, in the order things were said", async () => {
    const { courier, asked, stored, reports, settled } = courierWith();
    const [first, second] = [recording("first"), recording("second")];
    courier.take(first, 3);
    courier.take(second, 65.4);
    await settled();
    expect(asked).toEqual(["memo 3.0", `say ${memoText(urlOf(1), 3)}`, "memo 65.4", `say ${memoText(urlOf(2), 65.4)}`]);
    expect(stored.map((kept) => [kept.mood, kept.recording])).toEqual([["ops", first], ["ops", second]]);
    expect(reports).toEqual([{ state: "posted", seconds: 3 }, { state: "posted", seconds: 65.4 }]);
  });
});

describe("the courier, when magenta says no", () => {
  it("uploads a recording once, however many times the say after it fails", async () => {
    const { courier, asked, waits, states, settled } = courierWith({ say: [no(429, "slow down"), nothing(), no(502), "ok"] });
    courier.take(recording(), 4);
    await settled();
    const say = `say ${memoText(urlOf(1), 4)}`;
    expect(asked, "one upload, four tries at the say").toEqual(["memo 4.0", say, say, say, say]);
    expect(waits).toEqual([AFTER_SLOW, AFTER_NOTHING * 2, AFTER_NOTHING * 3]);
    expect(states()).toEqual(["waiting", "waiting", "waiting", "posted"]);
  });

  it("posts a memo magenta stored but won't transcribe, without words, and doesn't upload it again", async () => {
    // Voice's budget for the day is spent: magenta keeps the recording, and answers 429 with where it's kept.
    const kept = "/moods/media/" + "ab".repeat(32) + ".webm";
    const { courier, asked, waits, reports, settled } = courierWith({ memo: [no(429, SPENT, { url: kept, sha: "ab".repeat(32) })] });
    courier.take(recording(), 12);
    await settled();
    expect(asked).toEqual(["memo 12.0", `say ${memoText(kept, 12, SPENT)}`]);
    expect(asked[1]).toContain(`(not transcribed: ${SPENT})`);
    expect(waits, "it isn't a 'slow down': nothing is waited for").toEqual([]);
    expect(reports, "the microphone stays on: the recording is on the record").toEqual([{ state: "posted", seconds: 12, unheard: SPENT }]);
  });

  it("stops at once when the browser is signed out, even with a memo already stored", async () => {
    // re's case: the upload answers 429 with the url, and then the say is refused as signed out.
    const kept = "/moods/media/" + "cd".repeat(32) + ".webm";
    const { courier, asked, reports, settled } = courierWith({ memo: [no(429, SPENT, { url: kept })], say: [no(401, "sign in to write")] });
    courier.take(recording(), 7);
    await settled();
    expect(asked.map((ask) => ask.split(" ")[0]), "one upload, one say, and nothing after").toEqual(["memo", "say"]);
    expect(reports).toEqual([
      { state: "stopped", why: "you're no longer signed in to magenta" },
      { state: "lost", seconds: 7, why: "you're no longer signed in to magenta", noted: false },
    ]);
  });

  it("waits out a 'slow down' and a restart, and drops nothing", async () => {
    const { courier, asked, waits, states, settled } = courierWith({ memo: [no(429, "slow down"), no(502), nothing(), "ok"] });
    courier.take(recording(), 5);
    courier.take(recording(), 6);
    await settled();
    // Never stored, so uploading again is right. (A 429 with no address is a plain "slow down".)
    expect(asked).toEqual(["memo 5.0", "memo 5.0", "memo 5.0", "memo 5.0", `say ${memoText(urlOf(1), 5)}`, "memo 6.0", `say ${memoText(urlOf(2), 6)}`]);
    expect(waits).toEqual([AFTER_SLOW, AFTER_NOTHING * 2, AFTER_NOTHING * 3]);
    expect(states()).toEqual(["waiting", "waiting", "waiting", "posted", "posted"]);
  });

  it("turns the microphone off when one recording has waited three minutes, and still gets it there", async () => {
    const { courier, asked, waits, reports, states, now, settled } = courierWith({ memo: Array.from({ length: 10 }, nothing) });
    courier.take(recording(), 9);
    courier.take(recording(), 2);
    await settled();
    expect(Math.max(...waits), "the wait grows, but only so far").toBe(LONGEST_WAIT);
    expect(now()).toBeGreaterThanOrEqual(PATIENCE);
    expect(states().filter((state) => state === "stopped"), "said once").toHaveLength(1);
    expect(reports.find((report) => report.state === "stopped")).toEqual({ state: "stopped", why: "magenta hasn't taken what you said for 3 minutes (magenta isn't answering)" });
    // The microphone went off only once patience ran out: nine waits came first.
    expect(states().indexOf("stopped")).toBe(9);
    // And nothing was dropped for it: both recordings are in the Mood, late, in order.
    expect(states().slice(-2)).toEqual(["posted", "posted"]);
    expect(asked.slice(-3)).toEqual([`say ${memoText(urlOf(1), 9)}`, "memo 2.0", `say ${memoText(urlOf(2), 2)}`]);
    expect(states()).not.toContain("lost");
  });

  it("leaves a line in the Mood for a recording magenta can't take, and turns the microphone off", async () => {
    const { courier, asked, said, waits, reports, settled } = courierWith({ memo: [no(400, UNREADABLE)] });
    courier.take(recording(), 12);
    await settled();
    const why = `magenta said "${UNREADABLE}"`;
    expect(asked, "not tried again: it will never be readable").toEqual(["memo 12.0", `say ${lostText(12, why)}`]);
    expect(said[0].text).toBe(`🎙 (0:12 said in the circle wasn't written down: ${why})`);
    expect(waits).toEqual([]);
    expect(reports).toEqual([
      { state: "stopped", why },
      { state: "lost", seconds: 12, why, noted: true },
    ]);
  });

  it("tells the speaker when even that line can't be left", async () => {
    const { courier, reports, settled } = courierWith({ memo: [no(413, "larger than 25 MB")], say: [no(500)] });
    courier.take(recording(), 80);
    await settled();
    expect(reports.at(-1)).toEqual({ state: "lost", seconds: 80, why: 'magenta said "larger than 25 MB"', noted: false });
  });

  it("takes magenta at its word when it explains itself: 'voice isn't set up' is a no, not an outage", async () => {
    const unset = "voice isn't set up here (no ElevenLabs key)";
    const { courier, asked, waits, states, settled } = courierWith({ memo: [no(503, unset)] });
    courier.take(recording(), 3);
    await settled();
    expect(waits, "a 503 from something in front of magenta is waited out; magenta's own isn't").toEqual([]);
    expect(asked).toEqual(["memo 3.0", `say ${lostText(3, `magenta said "${unset}"`)}`]);
    expect(states()).toEqual(["stopped", "lost"]);
  });

  it("carries on with what's waiting behind a recording it couldn't write", async () => {
    const { courier, asked, states, settled } = courierWith({ memo: [no(400, UNREADABLE), "ok"] });
    courier.take(recording(), 1);
    courier.take(recording(), 2);
    await settled();
    expect(asked).toEqual(["memo 1.0", `say ${lostText(1, `magenta said "${UNREADABLE}"`)}`, "memo 2.0", `say ${memoText(urlOf(1), 2)}`]);
    expect(states()).toEqual(["stopped", "lost", "posted"]);
  });

  it("gives up everything waiting when nothing more can be written, and says so for each piece", async () => {
    const { courier, asked, reports, settled } = courierWith({ memo: [no(401, "sign in to write")] });
    for (const seconds of [1, 2, 3]) courier.take(recording(), seconds);
    await settled();
    const why = "you're no longer signed in to magenta";
    expect(asked, "magenta is asked once, and not again").toEqual(["memo 1.0"]);
    expect(reports).toEqual([{ state: "stopped", why }, ...[1, 2, 3].map((seconds) => ({ state: "lost", seconds, why, noted: false }))]);
    // Whatever was being said as the microphone went off comes in a moment later. It's told too, and magenta isn't troubled.
    courier.take(recording(), 4);
    expect(reports.at(-1)).toEqual({ state: "lost", seconds: 4, why, noted: false });
    expect(asked).toHaveLength(1);
  });

  it("stops for a Mood that's gone, a browser not allowed to write, and a magenta that's locked", async () => {
    const whys: string[] = [];
    for (const refusal of [no(404), no(403), no(423, "Moods are locked (scram by justin at 2026-11-28T03:00Z)")]) {
      const { courier, asked, reports, settled } = courierWith({ memo: [refusal] });
      courier.take(recording(), 1);
      await settled();
      expect(asked).toEqual(["memo 1.0"]);
      expect(reports.map((report) => report.state)).toEqual(["stopped", "lost"]);
      whys.push((reports[0] as { why: string }).why);
    }
    expect(whys).toEqual(["magenta has no #ops to write in", "magenta said 403", 'magenta said "Moods are locked (scram by justin at 2026-11-28T03:00Z)"']);
  });

  it("isn't thrown off by a listener that throws: nothing is posted twice", async () => {
    const pretend = pretendMagenta();
    const heard: string[] = [];
    const quiet = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const courier = new Courier("ops", pretend.magenta, (report) => {
      heard.push(report.state);
      throw new Error("the call bar fell over");
    }, pretendTime().time);
    courier.take(recording(), 1);
    courier.take(recording(), 2);
    await vi.waitFor(() => expect(courier.waiting).toBe(0));
    expect(pretend.asked.map((ask) => ask.split(" ")[0])).toEqual(["memo", "say", "memo", "say"]);
    expect(heard).toEqual(["posted", "posted"]);
    quiet.mockRestore();
  });
});
