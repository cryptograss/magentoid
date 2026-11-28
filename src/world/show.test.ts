import { describe, expect, it } from "vitest";
import { DARK, hasDrifted, pause, play, positionAt, putOn, readLink, seek, takeDown, type Show } from "./show";

describe("reading a pasted link", () => {
  it("knows a YouTube video however it's linked, and where to start", () => {
    for (const link of [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://youtu.be/dQw4w9WgXcQ?si=abc",
      "https://youtube.com/shorts/dQw4w9WgXcQ",
      "https://www.youtube.com/live/dQw4w9WgXcQ",
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=x",
    ]) {
      expect(readLink(link), link).toEqual({ kind: "youtube", src: "dQw4w9WgXcQ", start: 0 });
    }
    expect(readLink("https://youtu.be/dQw4w9WgXcQ?t=1m30s")).toMatchObject({ start: 90 });
    expect(readLink("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42")).toMatchObject({ start: 42 });
    expect(readLink("https://www.youtube.com/watch?v=short")).toHaveProperty("error");
    expect(readLink("https://www.youtube.com/@somechannel")).toHaveProperty("error");
  });

  it("knows a Release by its CID, its PickiPedia page, its wiki link or its gateway address", () => {
    const old = "Qmet33eDDm8p2rHciP1k9HVoQwmoAYT9ePn1zy7CnbumoZ";
    const newer = "Bafybeiavz2kvaf4rfv7q46hxse4fk2tcqpzm4mgr67jbdqa2wpdarcie5y";
    expect(readLink(old)).toEqual({ kind: "release", src: old, start: 0 });
    // PickiPedia capitalises page titles; the gateway wants the new style in lower case.
    expect(readLink(`https://pickipedia.xyz/wiki/Release:${newer}`)).toEqual({ kind: "release", src: newer.toLowerCase(), start: 0 });
    expect(readLink(`[[Release:${old}]]`)).toMatchObject({ kind: "release", src: old });
    expect(readLink(`https://ipfs.delivery-kid.cryptograss.live/ipfs/${old}/master.m3u8`)).toMatchObject({ kind: "release", src: old });
    expect(readLink("https://pickipedia.xyz/wiki/Shady_Grove")).toHaveProperty("error");
  });

  it("knows a stream from a file, and refuses the rest", () => {
    expect(readLink("https://example.org/live/master.m3u8?token=1")).toMatchObject({ kind: "hls" });
    expect(readLink("https://archive.org/download/x/tape.mp4")).toMatchObject({ kind: "file" });
    expect(readLink("https://example.org/a-page")).toHaveProperty("error");
    expect(readLink("http://example.org/tape.mp4")).toEqual({ error: "Only https links play here." });
    expect(readLink("javascript:alert(1)")).toHaveProperty("error");
    expect(readLink("not a link")).toHaveProperty("error");
  });
});

describe("the show", () => {
  const film = { kind: "release", src: "Qm", title: "A film", poster: "", page: "", audio: false, by: "skyler" };

  it("works out where a playing picture is from when it was last known", () => {
    const show: Show = { ...DARK };
    putOn(show, film, 0, 1_000);
    expect(positionAt(show, 11_000)).toBe(10);
    pause(show, 11_000);
    expect(positionAt(show, 99_000)).toBe(10);
    play(show, 100_000);
    expect(positionAt(show, 105_000)).toBe(15);
    seek(show, 60, 105_000);
    expect(positionAt(show, 106_000)).toBe(61);
  });

  it("ignores play, pause and seek while the screen is dark, and a seek to nowhere", () => {
    const show: Show = { ...DARK };
    play(show, 5);
    seek(show, 30, 5);
    expect(show).toEqual(DARK);
    putOn(show, film, 12, 0);
    seek(show, NaN, 10);
    seek(show, -50, 10);
    expect(show.position).toBe(0);
    takeDown(show);
    expect(show).toEqual(DARK);
  });

  it("only calls it drift when it's enough to notice", () => {
    expect(hasDrifted(10, 10.6, true)).toBe(false);
    expect(hasDrifted(10, 12, true)).toBe(true);
    expect(hasDrifted(10, 10.6, false)).toBe(true);
  });
});
