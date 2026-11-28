import { describe, expect, it, vi } from "vitest";
import { HOLLOW, LANTERN } from "../world/atlas";
import { mood } from "../world/testing";
import { Keeper, LINES_KEPT, type News } from "./keeper";
import type { Line, LiveMood, Magenta, Page } from "./magenta";

const line = (id: string, who = "justin", more: Partial<Line> = {}): Line => ({ id, who, human: true, text: `line ${id}`, at: `2026-11-28T00:00:${id.padStart(2, "0")}Z`, block: null, ...more });
const page = (lines: Line[], more: Partial<Page> = {}): Page => ({ lines, happenings: [], earliest: null, hasEarlier: false, ...more });

/** A magenta that answers from what the test puts in it, and counts how often it's asked. */
function pretend() {
  const said: Record<string, Line[]> = { ops: [line("1"), line("2")], general: [] };
  const live: Record<string, LiveMood> = {};
  const asked = { turns: [] as { slug: string; after?: string; before?: string; limit?: number }[], live: 0, moods: 0, recent: 0 };
  const magenta: Magenta = {
    moods: vi.fn(async () => {
      asked.moods++;
      return { moods: [mood("ops", { description: "keeping it up" }), mood("ops.backups"), mood("general")], names: ["justin", "Skyler"] };
    }),
    live: async () => {
      asked.live++;
      return live;
    },
    turns: async (slug, ask = {}) => {
      asked.turns.push({ slug, ...ask });
      const all = said[slug] ?? [];
      const from = ask.after ? all.findIndex((l) => l.id === ask.after) + 1 : 0;
      return page(all.slice(from));
    },
    todo: async () => [{ task: "look", who: ["re"], icon: "👀", link: "" }],
    seen: async () => [{ name: "justin", at: "2026-11-28T00:00:00Z" }],
    recent: async () => {
      asked.recent++;
      return Object.entries(said).flatMap(([slug, lines]) => lines.map((l) => ({ ...l, mood: slug })));
    },
    block: async () => 26_510_000,
    me: async () => null,
  };
  const speak = (slug: string, l: Line) => {
    said[slug].push(l);
    live[slug] = { said: l.at, busy: live[slug]?.busy ?? [], typing: [], recording: [] };
  };
  return { magenta, said, live, asked, speak };
}

/** A keeper nobody has set ticking: the tests call `tick()` when they want it to look. */
function keeperOn(magenta: Magenta) {
  return new Keeper(magenta, { live: 3_600_000, atlas: 3_600_000, extras: 3_600_000, block: 3_600_000 });
}

describe("the keeper", () => {
  it("builds the atlas from magenta's Moods, and knows which names are taken", async () => {
    const { magenta } = pretend();
    const keeper = keeperOn(magenta);
    await Promise.all([keeper.ready(), keeper.ready()]);
    expect(magenta.moods).toHaveBeenCalledTimes(1);
    expect(Object.keys(keeper.atlas.caverns).sort()).toEqual([HOLLOW, LANTERN, "general", "ops", "ops.backups"].sort());
    expect(keeper.taken.has("skyler")).toBe(true);
    expect(keeper.taken.has("magent")).toBe(true);
  });

  it("gives a traveller the talk so far, and the rest of what's known about the Mood", async () => {
    const { magenta } = pretend();
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const news = await keeper.backlog("ops");
    expect(news.lines!.map((l) => l.id)).toEqual(["1", "2"]);
    expect(news.lately).toMatchObject({ title: "ops", description: "keeping it up", threads: [{ id: "ops.backups", title: "#backups" }], todo: [{ task: "look" }], seen: [{ name: "justin" }] });
    expect((await keeper.backlog(LANTERN)).lines).toEqual([]);
  });

  it("reads a Mood's talk again only when something new was said there", async () => {
    const { magenta, asked, speak } = pretend();
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const heard: News[] = [];
    const stop = keeper.watch("ops", (news) => heard.push(news));
    await keeper.backlog("ops");
    const afterFirstLook = asked.turns.length;

    await keeper.tick();
    await keeper.tick();
    await keeper.tick();
    expect(asked.turns.length, "three looks with nothing said").toBe(afterFirstLook);
    expect(asked.live).toBe(3);

    speak("ops", line("3", "skyler"));
    await keeper.tick();
    expect(asked.turns.at(-1)).toEqual({ slug: "ops", after: "2" });
    expect(heard.flatMap((news) => news.lines ?? []).map((l) => l.id)).toEqual(["3"]);

    speak("general", line("9"));
    await keeper.tick();
    expect(asked.turns.filter((ask) => ask.slug === "general"), "nobody's in #general, so it isn't read").toEqual([]);
    stop();
  });

  it("never tells of a line twice, even when magenta answers with everything", async () => {
    const { magenta, speak } = pretend();
    magenta.turns = async () => page([line("1"), line("2"), line("3")]);
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const heard: News[] = [];
    const stop = keeper.watch("ops", (news) => heard.push(news));
    await keeper.backlog("ops");
    speak("ops", line("3"));
    await keeper.tick();
    expect(heard.flatMap((news) => news.lines ?? [])).toEqual([]);
    stop();
  });

  it("asks for the page before when the first has hardly a word on it", async () => {
    const { magenta, asked } = pretend();
    magenta.turns = async (slug, ask = {}) => {
      asked.turns.push({ slug, ...ask });
      return ask.before ? page([line("1"), line("2")]) : page([line("3")], { earliest: "step-0", hasEarlier: true });
    };
    const keeper = keeperOn(magenta);
    await keeper.ready();
    expect((await keeper.backlog("ops")).lines!.map((l) => l.id)).toEqual(["1", "2", "3"]);
    expect(asked.turns).toEqual([{ slug: "ops", limit: 400 }, { slug: "ops", before: "step-0", limit: 400 }]);
  });

  it("keeps only the newest lines", async () => {
    const { magenta, said } = pretend();
    said.ops = Array.from({ length: LINES_KEPT + 25 }, (_, i) => line(String(i)));
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const lines = (await keeper.backlog("ops")).lines!;
    expect(lines).toHaveLength(LINES_KEPT);
    expect(lines.at(-1)!.id).toBe(String(LINES_KEPT + 24));
  });

  it("lets the Hollow hear every Mood", async () => {
    const { magenta, speak, asked } = pretend();
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const heard: News[] = [];
    const stop = keeper.watch(HOLLOW, (news) => heard.push(news));
    expect((await keeper.backlog(HOLLOW)).lines!.every((l) => l.mood === "ops")).toBe(true);
    speak("general", line("7", "skyler"));
    await keeper.tick();
    expect(heard.flatMap((news) => news.lines ?? [])).toMatchObject([{ id: "7", mood: "general" }]);
    expect(asked.turns, "the Hollow reads no Mood's own talk").toEqual([]);
    stop();
  });

  it("tells a cavern when an emergent starts work there, once", async () => {
    const { magenta, live } = pretend();
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const heard: News[] = [];
    const stop = keeper.watch("ops", (news) => heard.push(news));
    await keeper.backlog("ops");
    await keeper.tick();
    heard.length = 0;
    live.ops = { said: null, busy: [{ emergent: "magent", doing: "thinking" }], typing: [], recording: [] };
    await keeper.tick();
    await keeper.tick();
    expect(heard.filter((news) => news.live)).toEqual([{ live: live.ops }]);
    stop();
  });

  it("carries on when magenta stops answering, and picks up when it's back", async () => {
    const { magenta, speak } = pretend();
    const keeper = keeperOn(magenta);
    await keeper.ready();
    const heard: News[] = [];
    const stop = keeper.watch("ops", (news) => heard.push(news));
    await keeper.backlog("ops");
    const working = magenta.live;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    magenta.live = async () => {
      throw new Error("magenta said 502");
    };
    await keeper.tick();
    await keeper.tick();
    expect(warn, "said once, not every look").toHaveBeenCalledTimes(1);
    magenta.live = working;
    speak("ops", line("3"));
    await keeper.tick();
    expect(heard.flatMap((news) => news.lines ?? []).map((l) => l.id)).toEqual(["3"]);
    warn.mockRestore();
    stop();
  });

  it("stops looking when the last cavern empties", async () => {
    vi.useFakeTimers();
    try {
      const { magenta, asked } = pretend();
      const keeper = new Keeper(magenta, { live: 1000, atlas: 3_600_000, extras: 3_600_000, block: 3_600_000 });
      await keeper.ready();
      const stopOps = keeper.watch("ops", () => {});
      const stopGeneral = keeper.watch("general", () => {});
      await vi.advanceTimersByTimeAsync(3100);
      expect(asked.live).toBe(3);
      stopOps();
      await vi.advanceTimersByTimeAsync(1000);
      expect(asked.live, "still one cavern with somebody in it").toBe(4);
      stopGeneral();
      await vi.advanceTimersByTimeAsync(5000);
      expect(asked.live).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });
});
