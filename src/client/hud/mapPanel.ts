import type { MapNow } from "../../server/main";
import { HOLLOW, LANTERN, type Cavern } from "../../world/atlas";
import { colourOf } from "../../world/people";
import { button, byId, css, el } from "./dom";
import { ago } from "./markdown";

/**
 * The map: every cavern, who's in it, and how lively its Mood is. Press a
 * row to go there.
 *
 * This is what stands in for magenta's list of Moods: the same list, as
 * places. Walking is for wandering; the map is for when you know where
 * you're going.
 */
export class MapPanel {
  /** Called to go somewhere. */
  travel: (to: string) => void = () => {};

  private sheet = byId("map");
  private refresh: ReturnType<typeof setInterval> | null = null;
  private here = "";

  constructor(private readonly read: () => Promise<MapNow | null>) {
    byId("mapButton").addEventListener("click", () => this.toggle());
    this.sheet.addEventListener("click", (event) => {
      if (event.target === this.sheet) this.close();
    });
  }

  get open(): boolean {
    return !this.sheet.hidden;
  }

  /** Which cavern you're in, so the map can mark it. */
  at(cavern: string) {
    this.here = cavern;
  }

  toggle() {
    if (this.open) return this.close();
    this.sheet.hidden = false;
    this.sheet.replaceChildren(el("div", { class: "box" }, el("h2", { text: "The caverns" }), el("p", { class: "empty", text: "Unrolling the map…" })));
    void this.draw();
    this.refresh = setInterval(() => void this.draw(), 5000);
  }

  close() {
    this.sheet.hidden = true;
    if (this.refresh) clearInterval(this.refresh);
    this.refresh = null;
  }

  private async draw() {
    const now = await this.read();
    if (!this.open) return;
    if (!now) {
      this.sheet.replaceChildren(el("div", { class: "box" }, el("h2", { text: "The caverns" }), el("p", { class: "empty", text: "The map can't be read just now: magenta isn't answering." })));
      return;
    }
    const caverns = now.atlas.caverns;
    const table = el("table");
    const row = (cavern: Cavern, thread: boolean) => {
      const mood = cavern.mood ? now.moods[cavern.mood] : undefined;
      const warm = el("span", { class: "warm" });
      warm.style.opacity = String(0.12 + 0.88 * (mood?.warmth ?? (cavern.mood ? 0 : 0.5)));
      // Who's in the cavern now, and which emergents are at work in its Mood.
      const people = el("span", { class: "who" });
      for (const traveller of now.here[cavern.id] ?? []) {
        // As on the figures in the cave: somebody magenta knows is named plainly, and a guest in dim italics.
        const who = el(traveller.known ? "b" : "i", { text: ` ${traveller.name}`, class: traveller.known ? "" : "guest" });
        who.style.color = css(colourOf(traveller.name));
        people.append(who);
      }
      for (const work of (cavern.mood && now.busy[cavern.mood]) || []) {
        const who = el("span", { text: ` ✦ ${work.emergent} ${work.doing}` });
        who.style.color = css(colourOf(work.emergent));
        people.append(who);
      }
      const last = mood?.lastAt ? `${mood.lastBy ?? "someone"}, ${ago(mood.lastAt)}` : "";
      const made = el("tr", { class: [thread ? "thread" : "", cavern.id === this.here ? "here" : ""].join(" ") }, el("td", {}, warm, cavern.title), el("td", {}, people), el("td", { class: "when", text: last }));
      made.tabIndex = 0;
      const go = () => {
        this.close();
        if (cavern.id !== this.here) this.travel(cavern.id);
      };
      made.addEventListener("click", go);
      made.addEventListener("keydown", (event) => {
        if (event.key === "Enter") go();
      });
      table.append(made);
      // A Mood's threads come straight under it. (A Mood's first tunnel is its way back, not a thread.)
      if (cavern.kind === "mood") for (const exit of cavern.exits.slice(1)) if (caverns[exit.to]) row(caverns[exit.to], true);
    };
    row(caverns[HOLLOW], false);
    row(caverns[LANTERN], false);
    // The Hollow's tunnels, after the Magic Lantern's, are the Moods that aren't threads.
    for (const exit of caverns[HOLLOW].exits.slice(1)) if (caverns[exit.to]) row(caverns[exit.to], false);

    const box = el("div", { class: "box" }, el("h2", { text: "The caverns" }), table, el("div", { class: "row" }, button("Close (M)", () => this.close())));
    const scrolled = this.sheet.querySelector(".box")?.scrollTop ?? 0;
    this.sheet.replaceChildren(box);
    box.scrollTop = scrolled;
  }
}
