import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Tickets: how a room knows a traveller is who they say they are.
 *
 * Only magenta knows who's signed in. So when a browser arrives, this server
 * asks magenta once ("whose browser is this?", server/main.ts) and hands the
 * browser a ticket: the name, when it runs out, and a signature only this
 * server can make. The browser shows the ticket at every cavern it walks
 * into, and the cavern checks the signature. Change a letter of the name and
 * the signature no longer fits.
 *
 * The secret is made fresh each time the server starts, so a restart makes
 * old tickets worthless. Browsers ask for a new one when they reconnect.
 */
export class Tickets {
  constructor(private readonly secret: Buffer = randomBytes(32)) {}

  issue(name: string, lastsMs = 12 * 3600 * 1000, now = Date.now()): string {
    const body = `${Buffer.from(name).toString("base64url")}.${now + lastsMs}`;
    return `${body}.${this.sign(body)}`;
  }

  /** The name on a ticket, or null if it's forged, mangled or run out. */
  read(ticket: unknown, now = Date.now()): string | null {
    if (typeof ticket !== "string") return null;
    const parts = ticket.split(".");
    if (parts.length !== 3) return null;
    const [name, expires, signature] = parts;
    const expected = Buffer.from(this.sign(`${name}.${expires}`));
    const given = Buffer.from(signature);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    if (!(Number(expires) > now)) return null;
    return Buffer.from(name, "base64url").toString();
  }

  private sign(body: string): string {
    return createHmac("sha256", this.secret).update(body).digest("base64url");
  }
}
