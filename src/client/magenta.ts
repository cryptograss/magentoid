/**
 * The browser's own words to magenta: saying something in a Mood, and
 * posting a voice memo.
 *
 * These go straight from the browser to magenta, never through the game's
 * server. That only works when the game is served from magenta's own address,
 * because then the browser sends along the cookie that says who's signed in.
 * So the game's server never holds anybody's sign-in, and what you say is
 * posted by you, as it would be from magenta's own page.
 */

/** magenta said no. `status` is the HTTP status; `message` is its reason, as it gave it. */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class MagentaApi {
  /** `base` is "" when magenta is at this same address. */
  constructor(private readonly base: string) {}

  /** Say something in a Mood, as whoever's signed in. */
  async say(mood: string, text: string): Promise<void> {
    await this.post(`/api/moods/${encodeURIComponent(mood)}/say/`, JSON.stringify({ text }), "application/json");
  }

  /** Store a recording, and get back the address it's kept at. magenta starts transcribing it at once. */
  async memo(mood: string, recording: Blob, seconds: number): Promise<string> {
    const answer = await this.post(`/api/moods/${encodeURIComponent(mood)}/memo/?seconds=${seconds.toFixed(3)}`, recording, recording.type || "audio/webm");
    return String(answer.url ?? "");
  }

  private async post(path: string, body: BodyInit, type: string): Promise<Record<string, unknown>> {
    const answer = await fetch(`${this.base}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": type, "X-CSRFToken": await this.token() },
      body,
    });
    const said = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
    if (!answer.ok) throw new Refused(answer.status, typeof said.error === "string" ? said.error : `magenta said ${answer.status}`);
    return said;
  }

  /**
   * The anti-forgery token magenta wants with every write. It keeps it in a
   * cookie; a browser that has never opened a page of magenta's has none
   * yet, and opening one fetches it.
   */
  private async token(): Promise<string> {
    const read = () => /(?:^|;\s*)csrftoken=([^;]+)/.exec(document.cookie)?.[1] ?? "";
    if (!read()) await fetch(`${this.base}/moods/`, { credentials: "same-origin" }).catch(() => undefined);
    return read();
  }
}

/** Seconds as a clock: 7 → "0:07", 75 → "1:15". */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** The message a memo is posted as. magenta knows this shape: it adds the words Scribe heard after it. */
export function memoText(url: string, seconds: number): string {
  return `🎙 [voice memo · ${clock(seconds)} · in the circle](${url})`;
}
