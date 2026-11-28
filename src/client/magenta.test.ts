import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MagentaApi, Refused, clock, lostText, memoText } from "./magenta";

/**
 * The browser's words to magenta: that a write carries the anti-forgery
 * token, that a refusal comes back with everything magenta said, and that
 * the messages the game posts are ones magenta reads the way it's meant to.
 */

const asked: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
let answers: Response[] = [];

beforeEach(() => {
  asked.length = 0;
  answers = [];
  vi.stubGlobal("document", { cookie: "theme=dark; csrftoken=abc123" });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    asked.push({ url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
    return answers.shift() ?? new Response("{}", { status: 200 });
  });
});
afterEach(() => vi.unstubAllGlobals());

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const recording = new Blob(["sound"], { type: "audio/webm;codecs=opus" });
const URL_KEPT = `/moods/media/${"ab".repeat(32)}.webm`;

describe("writing to magenta", () => {
  it("posts a memo with the token and its length, and says where magenta keeps it", async () => {
    answers = [json(201, { url: URL_KEPT, sha: "ab".repeat(32), mime: "audio/webm" })];
    expect(await new MagentaApi("").memo("ops.backups", recording, 4.25)).toBe(URL_KEPT);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ url: "/api/moods/ops.backups/memo/?seconds=4.250", method: "POST", body: recording });
    expect(asked[0].headers).toEqual({ "Content-Type": "audio/webm;codecs=opus", "X-CSRFToken": "abc123" });
  });

  it("says a line as JSON", async () => {
    answers = [json(201, { id: "1" })];
    await new MagentaApi("https://magenta.example").say("ops", "is it up?");
    expect(asked[0]).toMatchObject({ url: "https://magenta.example/api/moods/ops/say/", method: "POST", body: JSON.stringify({ text: "is it up?" }) });
  });

  it("hands back everything magenta said with a refusal: a memo refused can still have been kept", async () => {
    // What magenta answers when voice has spent its day's budget: the recording stored, and its address in the refusal.
    const spent = "voice has spent its $10.00 for today; it starts again at midnight UTC";
    answers = [json(429, { error: spent, url: URL_KEPT, sha: "ab".repeat(32) })];
    const refused = await new MagentaApi("").memo("ops", recording, 4).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Refused);
    expect(refused).toMatchObject({ status: 429, message: spent, explained: true, said: { error: spent, url: URL_KEPT } });

    // A plain "slow down" has no address in it. That's the difference between the two 429s.
    answers = [json(429, { error: "slow down" })];
    const slow = (await new MagentaApi("").memo("ops", recording, 4).catch((error: unknown) => error)) as Refused;
    expect(slow).toMatchObject({ status: 429, message: "slow down", explained: true });
    expect(slow.said.url).toBeUndefined();
  });

  it("tells magenta's own no from a no by whatever stands in front of it", async () => {
    answers = [new Response("<html>Bad Gateway</html>", { status: 502 })];
    const away = (await new MagentaApi("").say("ops", "hello").catch((error: unknown) => error)) as Refused;
    expect(away).toMatchObject({ status: 502, message: "magenta said 502", explained: false, said: {} });
  });

  it("won't take a memo as stored if magenta didn't say where", async () => {
    answers = [json(201, { sha: "ab".repeat(32) })];
    const error = await new MagentaApi("").memo("ops", recording, 4).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(Refused);
  });

  it("fetches a token first if the browser has none yet", async () => {
    const page = { cookie: "" };
    vi.stubGlobal("document", page);
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      asked.push({ url, method: init.method ?? "GET", headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
      if (url === "/moods/") page.cookie = "csrftoken=fresh"; // opening a page of magenta's sets the cookie
      return json(201, {});
    });
    await new MagentaApi("").say("ops", "hello");
    expect(asked.map((ask) => [ask.method, ask.url])).toEqual([["GET", "/moods/"], ["POST", "/api/moods/ops/say/"]]);
    expect(asked[1].headers["X-CSRFToken"]).toBe("fresh");
  });
});

describe("the messages the game posts", () => {
  // How magenta recognises a memo, a memo with no words, and one its page offers to hear again.
  // Copied from magenta 732178a: services/voice.py (_MEMO, _NOT_HEARD) and moods.html. If these change there, change them here.
  const MEMO = /🎙 \[(?:voice memo|audio)[^\]]*\]\(\/(?:moods|motions)\/media\/([0-9a-f]{64})\.[a-z0-9]+\)/;
  const NOT_HEARD = /\n\n\(not transcribed: [^\n]*\)/y;
  const HEAR_AGAIN = /🎙 \[(?:voice memo|audio)[^\]]*\]\([^)]*\)\n\n\(not transcribed: /;

  it("tells the time as a clock", () => {
    expect([0, 7, 59.6, 75, 3600].map(clock)).toEqual(["0:00", "0:07", "1:00", "1:15", "60:00"]);
  });

  it("posts a memo in the shape magenta adds words to", () => {
    const text = memoText(URL_KEPT, 7);
    expect(text).toBe(`🎙 [voice memo · 0:07 · in the circle](${URL_KEPT})`);
    expect(MEMO.exec(text)?.[1]).toBe("ab".repeat(32));
    expect(text.startsWith("🎙 [voice memo"), "the Mood's panel knows a memo by how it starts").toBe(true);
  });

  it("posts a memo without words in the shape magenta's page offers to hear again", () => {
    const text = memoText(URL_KEPT, 7, "voice has spent its $10.00 for today;\n it starts   again at midnight UTC");
    expect(text).toBe(`🎙 [voice memo · 0:07 · in the circle](${URL_KEPT})\n\n(not transcribed: voice has spent its $10.00 for today; it starts again at midnight UTC)`);
    const memo = MEMO.exec(text)!;
    // magenta looks for the note straight after the link, and on one line.
    NOT_HEARD.lastIndex = memo.index + memo[0].length;
    expect(NOT_HEARD.test(text)).toBe(true);
    expect(HEAR_AGAIN.test(text)).toBe(true);
  });

  it("marks a gap with a line that isn't a memo, on one line however the reason came", () => {
    const text = lostText(12, 'magenta said "not a recording\nthis understands"');
    expect(text).toBe('🎙 (0:12 said in the circle wasn\'t written down: magenta said "not a recording this understands")');
    expect(MEMO.test(text)).toBe(false);
    expect(lostText(1, "x".repeat(900)).length).toBeLessThan(300);
  });
});
