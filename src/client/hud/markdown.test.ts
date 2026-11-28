import { describe, expect, it } from "vitest";
import { ago, render } from "./markdown";

const places = { magenta: "https://magenta.example", pickipedia: "https://pickipedia.xyz" };
const html = (markdown: string) => render(markdown, places);

describe("drawing a message", () => {
  it("never lets a message's own HTML through", () => {
    for (const attack of [
      "<script>alert(1)</script>",
      '<img src=x onerror="alert(1)">',
      "[click](javascript:alert(1))",
      '[a](https://x.example/"onmouseover="alert(1))',
      "`<b>`",
      "```\n</pre><script>alert(1)</script>\n```",
      '[[Shady Grove"><script>alert(1)</script>]]',
      "![x](https://x.example/a.png\"onload=\"alert(1))",
      "\u0001" + "0" + "\u0001",
    ]) {
      const drawn = html(attack);
      // Only the handful of tags this file makes, none of them carrying a script of any kind.
      expect(drawn, attack).not.toMatch(/<(?!\/?(p|b|i|a|br|pre|code|span|audio|img)\b)/i);
      expect(drawn, attack).not.toMatch(/<[^>]*\son\w+\s*=/i);
      expect(drawn, attack).not.toMatch(/(href|src)="\s*javascript:/i);
    }
    expect(html("a < b && c > d")).toBe("<p>a &lt; b &amp;&amp; c &gt; d</p>");
    expect(html("I <3 this & that")).toBe("<p>I &lt;3 this &amp; that</p>");
  });

  it("draws the markdown people actually write", () => {
    expect(html("**Mind** the *stalagmites*, said `re`.")).toBe("<p><b>Mind</b> the <i>stalagmites</i>, said <code>re</code>.</p>");
    expect(html("one\ntwo\n\nthree")).toBe("<p>one<br>two</p><p>three</p>");
    expect(html("- a\n- b")).toBe("<p>• a<br>• b</p>");
    expect(html("@justin, look")).toContain('<span class="at">@justin</span>');
    expect(html("mail me@example.org")).not.toContain('class="at"');
    expect(html("2 * 3 * 4")).toBe("<p>2 * 3 * 4</p>");
  });

  it("links to the web, to PickiPedia and to other messages, each in a new tab", () => {
    expect(html("[the PR](https://github.com/x/y/pull/7)")).toBe('<p><a href="https://github.com/x/y/pull/7" target="_blank" rel="noopener">the PR</a></p>');
    expect(html("see [[Shady Grove]] and [[Cryptograss:Moods/ramp/Plan|the plan]]")).toBe(
      '<p>see <a href="https://pickipedia.xyz/wiki/Shady_Grove" target="_blank" rel="noopener">Shady Grove</a> and <a href="https://pickipedia.xyz/wiki/Cryptograss:Moods/ramp/Plan" target="_blank" rel="noopener">the plan</a></p>',
    );
    expect(html("at https://magentoid1.hunter.cryptograss.live/?name=justin.")).toContain('href="https://magentoid1.hunter.cryptograss.live/?name=justin"');
    expect(html("↩ #m-7b98fe1d-3036-456a-97d4-697154a4ec4a\nyes")).toContain('<a href="https://magenta.example/messages/7b98fe1d-3036-456a-97d4-697154a4ec4a" target="_blank" rel="noopener">↩</a>');
  });

  it("gives a voice memo a player, and keeps its words", () => {
    const sha = "2952d0c1ed4b7ebc2240c81867e8058fc5dd1a333b8358722716be2ddd3fbfcd";
    const drawn = html(`🎙 [voice memo · 0:02](/moods/media/${sha}.webm)\n\nSo this is magentoid, huh?`);
    expect(drawn).toContain(`<audio controls preload="none" src="https://magenta.example/moods/media/${sha}.webm"></audio>`);
    expect(drawn).toContain("🎙 0:02");
    expect(drawn).toContain("<p>So this is magentoid, huh?</p>");
  });

  it("shows a picture kept on magenta, and only links to one kept anywhere else", () => {
    const sha = "a".repeat(64);
    expect(html(`![a cave](/moods/media/${sha}.png)`)).toContain(`<img loading="lazy" alt="a cave" src="https://magenta.example/moods/media/${sha}.png/fit/200">`);
    expect(html("![a cave](https://elsewhere.example/cave.png)")).toBe('<p><a href="https://elsewhere.example/cave.png" target="_blank" rel="noopener">🖼 a cave</a></p>');
  });

  it("shows an emergent's asks as signs, and leaves its machinery out", () => {
    expect(html('Done. <merge to="magenta:re/foo"/>')).toBe('<p>Done. <span class="chip">🪢 merge: magenta:re/foo</span></p>');
    expect(html('<react emoji="👍" to="blu"/>')).toBe('<p><span class="chip">👍</span></p>');
    expect(html("<silent>nothing to add</silent>")).toBe("");
    expect(html("Carrying it.\n```handoff\nto: ramp\n---\nsecret context\n```")).toBe('<p>Carrying it.<br><span class="chip">handoff</span></p>');
    expect(html("talking about `<silent>` as a word")).toContain("<code>&lt;silent&gt;</code>");
  });

  it("cuts a long block of code short", () => {
    const drawn = html("```ts\n" + Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n") + "\n```");
    expect(drawn).toContain("line 11\n… 28 more lines</pre>");
  });
});

describe("how long ago", () => {
  it("says it the way people do", () => {
    const now = Date.parse("2026-11-28T02:00:00Z");
    expect(ago("2026-11-28T01:59:40Z", now)).toBe("just now");
    expect(ago("2026-11-28T01:30:00Z", now)).toBe("30 min ago");
    expect(ago("2026-11-27T23:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-11-19T01:42:00Z", now)).toBe("9 days ago");
    expect(ago("not a time", now)).toBe("");
  });
});
