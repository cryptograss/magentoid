import type { Release } from "../../server/releases";
import { PLAYABLE } from "../../world/show";
import { button, byId, el } from "./dom";

/**
 * The programme: choosing what to put on in the Magic Lantern. A list of
 * every Release that plays, a box to narrow it, and a place to paste a link.
 *
 * Resolves with a Release's CID or the link that was pasted, or null if
 * nothing was chosen. The server decides what it really is (world/show.ts).
 */
export function chooseShow(readReleases: () => Promise<Release[]>, mayPutLinks: boolean): Promise<string | null> {
  const sheet = byId("dialog");
  return new Promise((resolve) => {
    const done = (choice: string | null) => {
      sheet.hidden = true;
      sheet.replaceChildren();
      removeEventListener("keydown", onKey, true);
      resolve(choice);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") done(null);
    };

    const link = el("input");
    link.placeholder = "https://…";
    link.style.width = "100%";
    link.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && link.value.trim()) done(link.value.trim());
    });
    const narrow = el("input");
    narrow.placeholder = "Find a Release…";
    narrow.style.width = "100%";
    const list = el("div", { class: "programme" }, el("p", { class: "empty", text: "Asking PickiPedia what there is…" }));

    let releases: Release[] = [];
    const draw = () => {
      const wanted = narrow.value.trim().toLowerCase();
      const shown = releases.filter((release) => release.title.toLowerCase().includes(wanted));
      list.replaceChildren(
        ...(shown.length ? shown.map((release) => button(`${release.audio ? "🎵" : "🎞"} ${release.title}`, () => done(release.cid))) : [el("p", { class: "empty", text: releases.length ? "No Release by that name." : "PickiPedia isn't answering, so there's no list. A link still works." })]),
      );
    };
    narrow.addEventListener("input", draw);
    void readReleases().then((found) => {
      releases = found;
      draw();
    });

    const linksNote = mayPutLinks ? `Or paste a link: ${PLAYABLE}.` : "Or paste a link to a Release or a YouTube video. (Signed in to magenta, you can put on any stream or file.)";
    sheet.replaceChildren(
      el(
        "div",
        { class: "box" },
        el("h2", { text: "Put something on" }),
        el("p", { text: "Releases are films and songs that people here made and published. Everyone in the Magic Lantern sees what you choose, from the start." }),
        narrow,
        list,
        el("label", {}, linksNote, link),
        el("div", { class: "row" }, button("Put it on", () => link.value.trim() && done(link.value.trim()), { class: "primary" }), button("Never mind", () => done(null))),
      ),
    );
    sheet.onclick = (event) => {
      if (event.target === sheet) done(null);
    };
    sheet.hidden = false;
    addEventListener("keydown", onKey, true);
    narrow.focus();
  });
}
