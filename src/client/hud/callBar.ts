import type { Welcome } from "../../server/CavernRoom";
import type { Call, CallState } from "../voice/call";
import { ask, button, byId, el } from "./dom";

/**
 * The bar along the bottom for the circle: join it, mute, leave, and (always
 * in view while you're in it) whether what you say is being written down.
 *
 * Before the first time, it asks. Speaking in a Mood's cavern puts your words
 * and your voice into a public record, and nobody should find that out afterwards.
 */

const ASKED = "magentoid.circle.asked";
const ALWAYS = "magentoid.circle.always";

export class CallBar {
  private bar = byId("callbar");
  private welcome: Welcome | null = null;
  private inCircle = 0;

  constructor(private readonly call: Call) {}

  /** Whether to join the circle of each cavern you walk into without being asked each time. */
  get always(): boolean {
    return localStorage.getItem(ALWAYS) === "1";
  }

  /** A new cavern. If you've said to, join its circle straight away. */
  enter(welcome: Welcome) {
    this.welcome = welcome;
    this.draw(this.call.state);
    if (this.always) void this.call.join();
  }

  /** How many are in the circle here now, from the room. */
  count(inCircle: number) {
    if (inCircle === this.inCircle) return;
    this.inCircle = inCircle;
    this.draw(this.call.state);
  }

  /** Join, asking first if they've never been asked what joining means here. */
  async toggle() {
    const welcome = this.welcome;
    if (!welcome) return;
    if (this.call.state.inCircle) return this.call.leave();
    // Asked once for circles on the record, and once for the rest: they're different things to agree to.
    const kind = welcome.onRecord ? "record" : "open";
    if (localStorage.getItem(`${ASKED}.${kind}`) !== "1") {
      const always = el("input");
      always.type = "checkbox";
      always.checked = this.always;
      const answer = await ask("Join the circle?", [...this.terms(welcome).map((text) => el("p", { text })), el("label", {}, always, " Join the circle of every cavern I walk into, without asking")], ["Join", "Not now"]);
      if (answer !== "Join") return;
      localStorage.setItem(`${ASKED}.${kind}`, "1");
      localStorage.setItem(ALWAYS, always.checked ? "1" : "0");
    }
    await this.call.join();
  }

  draw(state: CallState) {
    const welcome = this.welcome;
    if (!welcome) return;
    const others = this.inCircle - (state.inCircle ? 1 : 0);
    if (!state.inCircle) {
      const who = this.inCircle ? `${this.inCircle} in the circle` : "nobody in the circle yet";
      this.bar.replaceChildren(button("🎙 Join the circle", () => void this.toggle(), { title: "Talk with whoever's in this cavern (V)" }), el("span", { class: "note", text: who }));
      return;
    }
    const dot = el("span", { class: state.recordingTo ? "dot rec" : "dot" });
    const words = state.recordingTo
      ? `on the record in #${state.recordingTo}`
      : state.listening
        ? "listening only"
        : welcome.cavern.mood
          ? "off the record (an open house)"
          : `off the record (${welcome.cavern.title} keeps none)`;
    const parts: HTMLElement[] = [el("span", { class: "state" }, dot, words)];
    if (!state.listening) parts.push(button(state.muted ? "🔇 Unmute" : "🎙 Mute", () => this.call.toggleMute(), { class: state.muted ? "on" : "", title: "Space" }));
    parts.push(button("Leave", () => this.call.leave(), { title: "V" }));
    parts.push(el("span", { class: "note", text: state.note || (others > 0 ? `with ${others} other${others === 1 ? "" : "s"}` : "nobody else is here yet") }));
    if (this.always) parts.push(button("stop joining by itself", () => {
      localStorage.setItem(ALWAYS, "0");
      this.draw(this.call.state);
    }));
    this.bar.replaceChildren(...parts);
  }

  /** What joining means in this cavern, in plain words. */
  private terms(welcome: Welcome): string[] {
    const mood = welcome.cavern.mood;
    if (welcome.onRecord) {
      return [
        `Everyone in the circle here hears you, and what you say is recorded and written into #${mood} as you say it, under your name.`,
        `#${mood} is public: anyone can read your words there and play your voice, and the emergents read them like anything else written in the Mood.`,
        // magenta's rule, for a name said aloud as for one typed: only an SSH-key sign-in may address an emergent.
        'A name said aloud counts as one typed. If you signed in to magenta with your SSH key, "Magent, …" wakes magent to answer. Signed in through PickiPedia, it wakes nobody.',
        "Mute, and nothing is sent or recorded. Leave the circle or the cavern, and it stops.",
        `If magenta stops taking what you say, your microphone goes off, and where it can, #${mood} gets a line saying something was missed.`,
      ];
    }
    if (!welcome.maySpeak) {
      return [`You can listen to the circle here. To speak in it, sign in to magenta first: what's said in #${mood} goes on the record, under the name of whoever said it.`];
    }
    return [
      "Everyone in the circle here hears you. Voices go straight from browser to browser.",
      mood
        ? "This is a preview at an address of its own, so nobody is signed in and nothing said here is recorded or written anywhere."
        : `${welcome.cavern.title} keeps no record: nothing said here is recorded or written anywhere. In a Mood's cavern, when you're signed in to magenta, it is.`,
    ];
  }
}
