import type { Welcome } from "../../server/CavernRoom";
import type { Lately, News } from "../../server/keeper";
import type { Hello } from "../../server/main";
import type { Line, LiveMood } from "../../server/magenta";
import { HOLLOW } from "../../world/atlas";
import { colourOf } from "../../world/people";
import { MagentaApi, Refused } from "../magenta";
import { button, byId, css, el } from "./dom";
import { ago, render } from "./markdown";

/**
 * The panel down the side: what's being said in this cavern's Mood, and
 * what else is known about it lately.
 *
 * The lines arrive from the server (which hears them from magenta) and are
 * only ever added to. If you're signed in to magenta, there's a box to say
 * something yourself, and that goes straight from your browser to magenta.
 */

const PLACES: Record<string, string> = {
  hollow: "Every Mood opens onto the Hollow. Whatever is said anywhere in magenta echoes here. Each tunnel is named for its Mood, and glows brighter the more that's been said in it lately.",
  theater: "The Magic Lantern. Put a film or a song on and watch it together: a Release, a YouTube video, a stream, or your own screen. Sit on a bench to watch.",
};

export class FeedPanel {
  /** Called when a new line arrives while you're here (not for the talk that was waiting). */
  onLine: (line: Line) => void = () => {};
  /** Called to walk somewhere: a thread's button, or a Mood's name in the Hollow. */
  travel: (to: string) => void = () => {};

  private root = byId("panel");
  private said = el("div", { class: "scroll" });
  private lately = el("div", { class: "scroll lately" });
  private foot = el("div", { class: "foot" });
  private tabs: Record<"said" | "lately", HTMLButtonElement>;
  private welcome: Welcome | null = null;
  private latelyNow: Lately | undefined;
  private live: LiveMood | undefined;
  private unread = 0;
  /** Whether the panel is open when it's left to itself. (The Magic Lantern closes it: it has no talk, and a screen to see.) */
  private wanted = true;

  constructor(
    private readonly hello: Hello,
    private readonly magenta: MagentaApi,
  ) {
    this.tabs = { said: button("Said", () => this.show("said")), lately: button("Lately", () => this.show("lately")) };
    this.root.append(el("div", { class: "tabs" }, this.tabs.said, this.tabs.lately), this.said, this.lately, this.foot);
    this.show("said");
    byId("talkButton").addEventListener("click", () => this.toggle());
    // A phone has no room for the talk and the cave at once: there it starts closed.
    this.wanted = !matchMedia("(max-width: 720px)").matches;
    this.root.hidden = !this.wanted;
    // "3 min ago" goes stale. Once a minute, say them all again.
    setInterval(() => {
      for (const when of this.root.querySelectorAll<HTMLElement>("[data-at]")) when.textContent = ago(when.dataset.at!);
    }, 60_000);
  }

  toggle() {
    this.root.hidden = !this.root.hidden;
    this.wanted = !this.root.hidden;
    if (!this.root.hidden) {
      this.unread = 0;
      this.said.scrollTop = this.said.scrollHeight;
    }
    this.count();
  }

  /** A new cavern: clear out the last one's talk. */
  enter(welcome: Welcome) {
    this.welcome = welcome;
    this.latelyNow = undefined;
    this.live = undefined;
    this.unread = 0;
    const theater = welcome.cavern.kind === "theater";
    this.said.replaceChildren(el("p", { class: "empty", text: "Listening…" }));
    this.root.hidden = theater || !this.wanted;
    this.show(theater ? "lately" : "said");
    this.drawLately();
    this.drawFoot();
    this.count();
  }

  news(news: News & { backlog?: boolean; trouble?: string }) {
    if (news.backlog) this.said.replaceChildren();
    if (news.trouble) this.said.append(el("p", { class: "empty", text: news.trouble }));
    if (news.backlog && !news.trouble && !news.lines?.length) {
      this.said.append(el("p", { class: "empty", text: this.welcome?.cavern.kind === "theater" ? "The Magic Lantern keeps no talk of its own." : "Nothing has been said here yet." }));
    }
    const atTheBottom = this.said.scrollHeight - this.said.scrollTop - this.said.clientHeight < 80;
    for (const line of news.lines ?? []) {
      this.said.querySelector(".empty")?.remove();
      this.said.append(this.draw(line, !news.backlog));
      if (!news.backlog) {
        this.onLine(line);
        if (this.root.hidden) this.unread++;
      }
    }
    if (news.lines?.length && (news.backlog || atTheBottom)) this.said.scrollTop = this.said.scrollHeight;
    if (news.lately) this.latelyNow = news.lately;
    if (news.live) this.live = news.live;
    if (news.lately || news.live) this.drawLately();
    this.count();
  }

  private show(tab: "said" | "lately") {
    this.said.hidden = tab !== "said";
    this.lately.hidden = tab !== "lately";
    this.tabs.said.classList.toggle("on", tab === "said");
    this.tabs.lately.classList.toggle("on", tab === "lately");
  }

  private count() {
    byId("talkButton").replaceChildren("💬 Talk", this.unread ? el("b", { text: ` ${this.unread}` }) : "");
  }

  private draw(line: Line, fresh: boolean): HTMLElement {
    const mood = line.mood ?? this.welcome?.cavern.mood ?? "";
    const who = el("span", { class: "who", text: line.who });
    who.style.color = css(colourOf(line.who));
    const when = el("span", { class: "when" });
    const stamp = el("span", { text: ago(line.at) });
    stamp.dataset.at = line.at;
    when.append(stamp, line.block ? ` · block ${line.block.toLocaleString("en")}` : "");
    if (line.mood) {
      // In the Hollow, each line says which Mood it came from. Press the name to walk there.
      const where = button(`#${line.mood}`, () => this.travel(line.mood!), { title: "Walk there" });
      where.style.cssText = "border:0;background:none;padding:0 0 0 0.5em;color:inherit;font-size:1em";
      when.append(where);
    }
    const link = el("a", { text: " ↗", title: "Open this message in magenta" });
    link.href = `${this.hello.magenta}/moods/${encodeURIComponent(mood)}/#m-${line.id}`;
    link.target = "_blank";
    link.rel = "noopener";
    when.append(link);
    const body = el("div");
    // The one place a message's text becomes HTML: render() escapes it first, and builds back only what's safe.
    body.innerHTML = render(line.text, this.hello);
    return el("div", { class: fresh ? "line new" : "line" }, who, when, body);
  }

  private drawLately() {
    const cavern = this.welcome?.cavern;
    if (!cavern) return;
    const parts: (HTMLElement | false)[] = [];
    const section = (title: string, ...inside: (HTMLElement | string)[]) => parts.push(el("h3", { text: title }), ...inside.map((part) => (typeof part === "string" ? el("p", { text: part }) : part)));
    const moment = (iso: string) => {
      const made = el("span", { class: "when", text: ` · ${ago(iso)}` });
      return made;
    };

    if (cavern.kind !== "mood") {
      section(cavern.title, PLACES[cavern.kind]);
      if (cavern.id === HOLLOW) section("Tunnels", `${cavern.exits.length - 1} Moods open off the Hollow. Press M for the map of them all.`);
    }
    const lately = this.latelyNow;
    if (lately) {
      section(`#${lately.title}`, lately.description || "This Mood has no description.");
      const born = lately.bornAtBlock ? ` since block ${lately.bornAtBlock.toLocaleString("en")}` : "";
      parts.push(el("p", { class: "when", text: `${lately.messages.toLocaleString("en")} messages${born}.` }));

      const live = this.live;
      if (live && (live.busy.length || live.typing.length || live.recording.length)) {
        section(
          "Right now",
          el(
            "ul",
            {},
            ...live.busy.map((work) => {
              const who = el("b", { text: work.emergent });
              who.style.color = css(colourOf(work.emergent));
              return el("li", {}, who, ` is ${work.doing}`);
            }),
            ...live.typing.map((name) => el("li", { text: `${name} is typing…` })),
            ...live.recording.map((name) => el("li", { text: `🎙 ${name} is recording a voice memo…` })),
          ),
        );
      }
      if (lately.threads.length) section("Threads", el("div", {}, ...lately.threads.map((thread) => button(thread.title, () => this.travel(thread.id), { title: "Walk there" }))));
      if (lately.todo.length) section("To do", el("ul", {}, ...lately.todo.slice(0, 8).map((todo) => el("li", {}, `${todo.icon} `, linked(todo.task, todo.link), todo.who.length ? el("span", { class: "when", text: ` · ${todo.who.join(", ")}` }) : ""))));
      if (lately.seen.length) section("Who's spoken here", el("ul", {}, ...lately.seen.slice(0, 8).map((person) => el("li", {}, person.name, moment(person.at)))));
      if (lately.happenings.length) section("What's happened", el("ul", {}, ...lately.happenings.map((happening) => el("li", {}, `${happening.icon} `, linked(happening.text, happening.link), moment(happening.at)))));
      const page = el("a", { text: `Open #${lately.title} in magenta ↗` });
      page.href = `${this.hello.magenta}/moods/${encodeURIComponent(cavern.mood ?? "")}/`;
      page.target = "_blank";
      page.rel = "noopener";
      parts.push(el("p", {}, page));
    }
    this.lately.replaceChildren(...parts.filter((part): part is HTMLElement => part !== false));
  }

  /** Under the talk: a box to write in, or why there isn't one. */
  private drawFoot() {
    const welcome = this.welcome!;
    const mood = welcome.cavern.mood;
    if (!mood) {
      this.foot.replaceChildren(welcome.cavern.kind === "hollow" ? "The Hollow only listens. Walk into a Mood to say something in it." : "Nothing said in the Magic Lantern is written down.");
      return;
    }
    if (!welcome.known) {
      if (this.hello.sameOrigin) {
        const signIn = el("a", { text: "Sign in to magenta" });
        signIn.href = `${this.hello.magenta}/moods/`;
        this.foot.replaceChildren(signIn, ` to write in #${mood}, then come back down.`);
      } else {
        this.foot.replaceChildren("This is a preview at an address of its own, so nobody can be signed in: reading only.");
      }
      return;
    }
    const box = el("textarea");
    box.placeholder = `Say something in #${mood}, as ${welcome.name}`;
    const note = el("span");
    const send = async () => {
      const text = box.value.trim();
      if (!text) return;
      box.disabled = true;
      try {
        await this.magenta.say(mood, text);
        box.value = "";
        note.textContent = "Said. It'll be here in a moment.";
      } catch (error) {
        note.textContent = error instanceof Refused ? `magenta said no: ${error.message}` : "That didn't reach magenta. Try again?";
      } finally {
        box.disabled = false;
        box.focus();
      }
    };
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void send();
      }
      if (event.key === "Escape") box.blur();
    });
    this.foot.replaceChildren(box, el("div", { class: "row" }, note, button("Say it", () => void send())));
  }
}

/** Some words, as a link if there's somewhere for them to go. */
function linked(text: string, link: string): HTMLElement {
  if (!link) return el("span", { text });
  const made = el("a", { text });
  made.href = link;
  made.target = "_blank";
  made.rel = "noopener";
  return made;
}
