/**
 * Small tools for building what's drawn over the cavern.
 *
 * Everything on the page is made here from plain parts: a tag, some text.
 * Text is always put in as text (`textContent`), never as HTML, so nothing a
 * person typed can turn into markup. The one place HTML is made from what
 * people wrote is hud/markdown.ts, which is careful about it.
 */

type Child = Node | string | null | undefined | false;

/** Make an element: its tag, a class and some text if wanted, and what goes inside it. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: { class?: string; text?: string; title?: string } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (props.class) made.className = props.class;
  if (props.text !== undefined) made.textContent = props.text;
  if (props.title) made.title = props.title;
  made.append(...children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false));
  return made;
}

/** A button that does something. */
export function button(text: string, press: () => void, props: { class?: string; title?: string } = {}): HTMLButtonElement {
  const made = el("button", { ...props, text });
  made.type = "button";
  made.addEventListener("click", press);
  return made;
}

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** A hex colour number as CSS: 0xff67fd → "#ff67fd". */
export const css = (colour: number) => `#${colour.toString(16).padStart(6, "0")}`;

/** Say something briefly at the top of the screen. */
export function toast(text: string) {
  const made = el("div", { class: "toast", text });
  byId("toasts").append(made);
  setTimeout(() => made.remove(), 7200);
}

/** Is somebody typing into a box? Then the keys are for the box, not for walking. */
export function typing(): boolean {
  const focus = document.activeElement;
  return focus instanceof HTMLInputElement || focus instanceof HTMLTextAreaElement || focus instanceof HTMLSelectElement;
}

/**
 * Ask a question over the game, and wait for the answer. Resolves with the
 * label of the button pressed, or null if it was dismissed (Escape, or a
 * click outside).
 */
export function ask(title: string, body: Child[], answers: string[]): Promise<string | null> {
  const sheet = byId("dialog");
  return new Promise((resolve) => {
    const done = (answer: string | null) => {
      sheet.hidden = true;
      sheet.replaceChildren();
      removeEventListener("keydown", onKey, true);
      resolve(answer);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") done(null);
    };
    const buttons = answers.map((answer, i) => button(answer, () => done(answer), { class: i === 0 ? "primary" : "" }));
    sheet.replaceChildren(el("div", { class: "box" }, el("h2", { text: title }), ...body, el("div", { class: "row" }, ...buttons.reverse())));
    sheet.onclick = (event) => {
      if (event.target === sheet) done(null);
    };
    sheet.hidden = false;
    addEventListener("keydown", onKey, true);
    buttons[buttons.length - 1].focus();
  });
}
