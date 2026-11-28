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

/**
 * magenta said no. `status` is the HTTP status, `message` is its reason as it
 * gave it, and `said` is the whole of its answer.
 *
 * The whole answer is kept because a "no" can still carry news. When voice has
 * spent its budget for the day, magenta stores a memo, declines to transcribe
 * it, and answers 429 with the memo's `url`: refused, but kept. Read as a plain
 * "slow down", that memo would be uploaded over and over (voice/courier.ts).
 */
export class Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly said: Record<string, unknown> = {},
  ) {
    super(message);
  }

  /** Whether the reason is magenta's own, in its own words. If not, something in front of magenta answered for it, or it fell over. */
  get explained(): boolean {
    return typeof this.said.error === "string";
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
    if (typeof answer.url !== "string" || !answer.url) throw new Error("magenta took the recording but didn't say where it's kept");
    return answer.url;
  }

  private async post(path: string, body: BodyInit, type: string): Promise<Record<string, unknown>> {
    const answer = await fetch(`${this.base}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": type, "X-CSRFToken": await this.token() },
      body,
    });
    const said = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
    if (!answer.ok) throw new Refused(answer.status, typeof said.error === "string" ? said.error : `magenta said ${answer.status}`, said);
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

/**
 * The message a memo is posted as. magenta knows this shape: it adds the words Scribe heard after it.
 *
 * `unheard` is why there will be no words, for a memo magenta stored but won't
 * transcribe. It's written the way magenta writes it for a memo it couldn't
 * hear, so magenta's page offers "hear again" on it once it can.
 */
export function memoText(url: string, seconds: number, unheard?: string): string {
  const memo = `🎙 [voice memo · ${clock(seconds)} · in the circle](${url})`;
  return unheard ? `${memo}\n\n(not transcribed: ${oneLine(unheard)})` : memo;
}

/** The line left in a Mood where something was said aloud and couldn't be written down: the gap, marked. */
export function lostText(seconds: number, why: string): string {
  return `🎙 (${clock(seconds)} said in the circle wasn't written down: ${oneLine(why)})`;
}

/** A reason, as given by a server, made fit to sit inside one line of a message. */
function oneLine(reason: string): string {
  return reason.replace(/\s+/g, " ").trim().slice(0, 240);
}
