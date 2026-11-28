/**
 * Turn what somebody wrote in a Mood into HTML that's safe to put on the page.
 *
 * Messages are written in markdown, by people and emergents, and anyone can
 * sign in to magenta and write one. So this starts by escaping every
 * character that means something to a browser, and then builds back only the
 * few things a message is allowed to become: bold, a link, a voice memo's
 * player. Nothing a message contains is ever handed to the browser as HTML.
 *
 * It's a small part of what magenta's own page draws. A message that's more
 * than this can show (a poll, a clip) is one click away, on magenta itself.
 */

export interface Places {
  /** Where magenta is ("" when it's at this same address), and PickiPedia. */
  magenta: string;
  pickipedia: string;
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escape = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]);

/** Blocks an emergent writes for magenta's machinery, not for readers. */
const MACHINERY = new Set(["voice", "settings", "handoff"]);
/** The asks and gestures an emergent makes with a tag, and the sign each is shown as. */
const GESTURES: Record<string, string> = { merge: "🪢 merge", deploy: "🖥️ deploy", tools: "🔨 tools", react: "", wait: "⏳ waiting", take: "✋ taking it", silent: "" };

const out = (href: string, label: string) => `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;

export function render(markdown: string, places: Places): string {
  // Code comes out first and goes back in last, so nothing inside it is read as markdown.
  const kept: string[] = [];
  const keep = (html: string) => `\u0001${kept.push(html) - 1}\u0001`;

  let text = markdown.replace(/[\u0000-\u0002]/g, "");
  text = text.replace(/```([\w-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, language: string, code: string) => {
    if (MACHINERY.has(language)) return keep(`<span class="chip">${escape(language)}</span>`);
    const lines = code.replace(/\n$/, "").split("\n");
    const shown = lines.length > 14 ? [...lines.slice(0, 12), `… ${lines.length - 12} more lines`] : lines;
    return keep(`<pre>${escape(shown.join("\n"))}</pre>`);
  });
  text = text.replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${escape(code)}</code>`));

  text = escape(text);

  // A voice memo: its recording, to play. (Its words, if magenta heard any, are the lines after it.)
  text = text.replace(/🎙 \[([^\]\n]*)\]\((\/(?:moods|motions)\/media\/[0-9a-f]{64}\.(?:webm|ogg|m4a|mp3|wav))\)/g, (_, label: string, path: string) =>
    keep(`<span class="memo">🎙 ${label.replace(/^voice memo\s*·?\s*/, "")}<audio controls preload="none" src="${places.magenta}${path}"></audio></span>`),
  );
  // A picture kept on magenta is shown. One from anywhere else is only a link: a reader's
  // browser doesn't fetch from somewhere nobody chose.
  text = text.replace(/!\[([^\]\n]*)\]\((\/(?:moods|motions)\/media\/[0-9a-f]{64}\.(?:png|jpg|gif|webp))\)/g, (_, alt: string, path: string) =>
    keep(`<a href="${places.magenta}${path}" target="_blank" rel="noopener"><img loading="lazy" alt="${alt}" src="${places.magenta}${path}/fit/200"></a>`),
  );
  text = text.replace(/!\[([^\]\n]*)\]\((https:\/\/[^)\s]+)\)/g, (_, alt: string, url: string) => keep(out(url, `🖼 ${alt || "a picture"}`)));
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label: string, url: string) => keep(out(url, label)));
  text = text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, page: string, label?: string) =>
    keep(out(`${places.pickipedia}/wiki/${encodeURI(unescape(page).trim().replace(/ /g, "_"))}`, label ?? page)),
  );
  text = text.replace(/https?:\/\/[^\s<>\u0001]+[^\s<>\u0001.,;:!?)\]]/g, (url) => keep(out(url, url.replace(/^https?:\/\//, "").slice(0, 60))));

  // "↩ #m-…": an answer to a message, and any other mention of one, link to it on magenta.
  text = text.replace(/(↩ )?#m-([0-9a-f]{8})-[0-9a-f-]{27}/g, (whole, reply?: string) =>
    keep(out(`${places.magenta}/messages/${whole.replace(/^↩ /, "").slice(3)}`, reply ? "↩" : "that message")),
  );
  // An ask or a gesture, made with a tag: shown as a small sign, never as a tag.
  text = text.replace(/&lt;(merge|deploy|tools|react|wait|take|silent)\b(.*?)\/?&gt;(?:[\s\S]*?&lt;\/\1&gt;)?/g, (_, tag: string, rest: string) => {
    const about = /(?:to|for|emoji)=&quot;(.*?)&quot;/.exec(rest)?.[1] ?? "";
    if (tag === "react") return about ? `<span class="chip">${about}</span>` : "";
    return GESTURES[tag] ? `<span class="chip">${GESTURES[tag]}${about ? `: ${about}` : ""}</span>` : "";
  });

  text = text
    .replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[\s(])\*([^*\s][^*\n]*)\*(?=[\s).,;:!?]|$)/gm, "$1<i>$2</i>")
    .replace(/(^|[\s(])_([^_\s][^_\n]*)_(?=[\s).,;:!?]|$)/gm, "$1<i>$2</i>")
    .replace(/(^|[^\w@/.])@([A-Za-z][\w.-]*)/g, '$1<span class="at">@$2</span>')
    .replace(/^#{1,6}\s+(.+)$/gm, "<b>$1</b>")
    .replace(/^\s*[-*–]\s+/gm, "• ");

  const paragraphs = text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${paragraph.replace(/\n/g, "<br>")}</p>`);
  return paragraphs.join("").replace(/\u0001(\d+)\u0001/g, (_, index: string) => kept[Number(index)]);
}

/** What `escape` did, undone: for a page title that goes into an address, not onto the page. */
function unescape(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[name]!);
}

/** "3 min ago", "2 h ago", "5 days ago": how long since an ISO time. */
export function ago(iso: string, now = Date.now()): string {
  const seconds = Math.max(0, (now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 50) return "just now";
  if (seconds < 3300) return `${Math.max(1, Math.round(seconds / 60))} min ago`;
  if (seconds < 86_400) return `${Math.round(seconds / 3600)} h ago`;
  const days = Math.round(seconds / 86_400);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
