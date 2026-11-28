import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { httpMagenta, toHappening, toPage, toSummary, LINE_CHARS } from "./magenta";
import { standIn } from "./standin";

/** These answers are trimmed copies of what the real magenta said on 28 Nov 2026. */
describe("reading magenta's answers", () => {
  it("boils a Mood down to what the game shows", () => {
    const summary = toSummary({
      slug: "interfaces.at-a-glance",
      title: "at-a-glance",
      description: "",
      eth_blockheight: 26459965,
      message_count: 766,
      last_at: "2026-11-27T23:20:55+00:00",
      participants: ["justin", "magent", "rj"],
      thread_of: "interfaces",
      archived: false,
      temperature: {
        humans: { day: 8, warm: 8, last_at: "2026-11-27T23:17:31+00:00", last_by: "justin" },
        emergents: { day: 3, warm: 3, last_at: "2026-11-27T23:20:55+00:00", last_by: "magent" },
      },
    });
    expect(summary).toMatchObject({ slug: "interfaces.at-a-glance", threadOf: "interfaces", messages: 766, bornAtBlock: 26459965, lastBy: "magent" });
    expect(summary.warmth).toBeGreaterThan(0.7);
    expect(toSummary({ slug: "quiet" })).toMatchObject({ title: "quiet", warmth: 0, lastBy: null, threadOf: null, archived: false });
  });

  it("keeps what was said, and knows which thing on the page is oldest", () => {
    const page = toPage(
      {
        turns: [
          { id: "t1", sender: "rj", is_human: true, created_at: "2026-11-27T23:10:27+00:00", text: "okay, found at-a-glance", block: 26509747 },
          { id: "t2", sender: "magent", is_human: false, created_at: "2026-11-27T23:11:00+00:00", text: "   " },
          { id: "t3", sender: "justin", is_human: true, created_at: "2026-11-27T23:12:00+00:00", text: "gone", deleted: true },
          { id: "t4", sender: "blu", is_human: false, created_at: "2026-11-27T23:13:00+00:00", text: "x".repeat(5000) },
        ],
        steps: [{ id: "s0", created_at: "2026-11-27T23:00:00+00:00" }],
        events: [{ id: "e1", created_at: "2026-11-27T23:09:00+00:00", type: "wiki-missed", title: "File:X.png" }],
        has_earlier: true,
      },
      "https://pickipedia.xyz",
    );
    expect(page.lines.map((line) => line.id)).toEqual(["t1", "t4"]);
    expect(page.lines[0]).toMatchObject({ who: "rj", human: true, block: 26509747 });
    expect([...page.lines[1].text]).toHaveLength(LINE_CHARS);
    expect(page.lines[1].text.endsWith("…")).toBe(true);
    expect(page).toMatchObject({ earliest: "s0", hasEarlier: true, happenings: [] });
    expect(toPage(null, "")).toEqual({ lines: [], happenings: [], earliest: null, hasEarlier: false });
  });

  it("says each kind of happening in a few words, and only links to the web", () => {
    const say = (event: object) => toHappening({ id: "e", created_at: "2026-11-28T00:00:00Z", ...event }, "https://pickipedia.xyz");
    expect(say({ type: "deploy", server: "pickipedia", state: "finished", by: "", note: "https://pickipedia.xyz/wiki/x" })).toMatchObject({ text: "pickipedia redeployed", link: "https://pickipedia.xyz/wiki/x" });
    expect(say({ type: "deploy", server: "hunter", state: "failed", by: "justin", note: "javascript:alert(1)" })).toMatchObject({ text: "hunter redeploy failed, by justin", link: "" });
    expect(say({ type: "deploy", server: "hunter", state: "started" })).toBeNull();
    expect(say({ type: "merged", by: "justin", pull: "magenta:magent/thread-namespaces", commit_url: "https://github.com/x" })?.text).toBe("justin merged magenta:magent/thread-namespaces");
    expect(say({ type: "wiki", kind: "edit", user: "Blu", title: "Cryptograss:Bacon graphs/Priority" })).toMatchObject({ text: "Blu edited Cryptograss:Bacon graphs/Priority", link: "https://pickipedia.xyz/wiki/Cryptograss:Bacon_graphs/Priority" });
    expect(say({ type: "alarm", job: "cron-health", stage: "hunter disk", state: "red", url: "https://maybelle.cryptograss.live/job/x" })?.text).toBe("cron-health: hunter disk went red");
    expect(say({ type: "handoff", by: "magent", about: "re's branches", from_mood: "docs-tests-qa" })?.text).toBe('magent carried "re\'s branches" from #docs-tests-qa');
    expect(say({ type: "something-new" })).toBeNull();
  });
});

describe("asking a magenta", () => {
  const magenta = standIn();
  let ask: ReturnType<typeof httpMagenta>;
  let close: () => Promise<void>;
  beforeAll(async () => {
    const listening = await magenta.listen();
    ask = httpMagenta(listening.url, "https://pickipedia.xyz");
    close = listening.close;
  });
  afterAll(() => close());

  it("reads the Moods, the people, and what's live", async () => {
    magenta.say("ops", "justin", "is it up?");
    magenta.setBusy("ops", [{ emergent: "re", doing: "reading a log" }]);
    const { moods, names } = await ask.moods();
    expect(moods.find((mood) => mood.slug === "ops.backups")?.threadOf).toBe("ops");
    expect(moods.find((mood) => mood.slug === "blogish")?.archived).toBe(true);
    expect(names).toContain("skyler");
    const live = await ask.live();
    expect(live.ops.busy).toEqual([{ emergent: "re", doing: "reading a log" }]);
    expect(live.ops.said).toBeTruthy();
    expect(await ask.block()).toBeGreaterThan(26_000_000);
  });

  it("reads a page of talk, then only what came after it", async () => {
    const first = magenta.say("magentoid", "skyler", "one");
    magenta.say("magentoid", "magent", "two");
    expect((await ask.turns("magentoid", { limit: 400 })).lines.map((line) => line.text)).toEqual(["one", "two"]);
    expect((await ask.turns("magentoid", { after: first.id })).lines.map((line) => line.text)).toEqual(["two"]);
    expect((await ask.recent()).map((line) => line.mood)).toContain("magentoid");
    expect((await ask.recent()).find((line) => line.who === "magent")?.human).toBe(false);
    expect(await ask.todo("magentoid")).toEqual([{ task: "Walk the caverns and say what feels wrong", who: ["fibonacci"], icon: "👀", link: "https://example.org/" }]);
    expect((await ask.seen("magentoid")).map((person) => person.name)).toEqual(["skyler"]);
    await expect(ask.turns("no-such-mood")).rejects.toThrow("404");
  });

  it("asks whose browser it is with the sign-in cookie alone", async () => {
    // A magenta that only notes down which cookies it was sent.
    let sent: string | undefined;
    const noting = createServer((req, res) => {
      sent = req.headers.cookie;
      res.setHeader("Content-Type", "application/json").end('{"name":"justin"}');
    });
    await new Promise<void>((resolve) => noting.listen(0, "127.0.0.1", () => resolve()));
    const there = httpMagenta(`http://127.0.0.1:${(noting.address() as { port: number }).port}`, "");
    expect(await there.me("theme=dark; mood_device=abc123; csrftoken=xyz; session=secret")).toBe("justin");
    expect(sent, "nothing else a browser sends is passed on").toBe("mood_device=abc123");
    sent = undefined;
    expect(await there.me("theme=dark; session=secret")).toBeNull();
    expect(sent, "with no sign-in cookie, magenta isn't asked at all").toBeUndefined();
    await new Promise((resolve) => noting.close(resolve));

    expect(await ask.me("theme=dark; mood_device=standin-justin; csrftoken=abc")).toBe("justin");
    expect(await ask.me("mood_device=someone-elses")).toBeNull();
    expect(await ask.me("theme=dark")).toBeNull();
    expect(await ask.me("")).toBeNull();
  });
});

describe("going easy on magenta", () => {
  it("reads one Mood's talk at a time, however many are wanted at once", async () => {
    let atOnce = 0;
    let most = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      most = Math.max(most, ++atOnce);
      await new Promise((resolve) => setTimeout(resolve, 20));
      atOnce--;
      return new Response(JSON.stringify({ turns: [] }));
    }) as typeof fetch;
    try {
      const ask = httpMagenta("http://magenta.example", "https://pickipedia.xyz");
      await Promise.all(["a", "b", "c", "d"].map((slug) => ask.turns(slug)));
      expect(most).toBe(1);
      // One that fails doesn't hold up the ones behind it.
      globalThis.fetch = (async () => new Response("no", { status: 502 })) as typeof fetch;
      await expect(ask.turns("a")).rejects.toThrow("502");
      globalThis.fetch = (async () => new Response(JSON.stringify({ turns: [] }))) as typeof fetch;
      expect((await ask.turns("b")).lines).toEqual([]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
