/**
 * How this server is set up, read once from the environment.
 *
 * There are three ways to run it, and only these settings differ between them
 * (docs/deploying.md says more):
 *
 * - **At magenta's own address** (`MAGENTA_SAME_ORIGIN=1`): the real thing. The
 *   web server in front sends /magentoid/ here and everything else to magenta,
 *   so a browser signed in to magenta is signed in here too.
 * - **A preview at an address of its own** (`OPEN_HOUSE=1`): nobody can be
 *   signed in, so everyone is a guest, guests may do everything, and nothing
 *   said is recorded.
 * - **On your own machine, with a stand-in for magenta** (`GATEWAY=1`): this
 *   server plays the web server in front as well. See server/standin.ts.
 */

const flag = (name: string) => ["1", "true", "yes"].includes((process.env[name] ?? "").toLowerCase());
const without = (url: string) => url.replace(/\/+$/, "");

/** Where this server asks magenta things. */
const magentaUrl = without(process.env.MAGENTA_URL ?? "https://magenta.cryptograss.live");
const sameOrigin = flag("MAGENTA_SAME_ORIGIN") || flag("GATEWAY");

export const config = {
  magentaUrl,
  /** True when a browser reaches magenta at the same address as the game, and so can be signed in. */
  sameOrigin,
  /** Where a browser finds magenta, for links and pictures: "" means "right here". */
  magentaForBrowsers: sameOrigin ? "" : without(process.env.MAGENTA_PUBLIC_URL ?? magentaUrl),
  /** Guests may speak and put any link on the screen, and nothing is written down. For previews. */
  openHouse: flag("OPEN_HOUSE"),
  /** Pass magenta's own paths through to MAGENTA_URL. Only for a stand-in on this machine (server/gateway.ts). */
  gateway: flag("GATEWAY"),
  pickipediaUrl: without(process.env.PICKIPEDIA_URL ?? "https://pickipedia.xyz"),
  /** Where Releases are served from: delivery-kid's IPFS gateway. */
  ipfsGateway: without(process.env.IPFS_GATEWAY ?? "https://ipfs.delivery-kid.cryptograss.live"),
  /**
   * How two browsers find a path to each other for a call (WebRTC's "ICE servers").
   * These public STUN servers only tell a browser its own address. Some networks
   * need a relay (TURN) as well, and we don't run one yet: see docs/deploying.md.
   */
  iceServers: readIce(process.env.ICE_SERVERS),
};

function readIce(text: string | undefined): { urls: string | string[]; username?: string; credential?: string }[] {
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      console.warn("ICE_SERVERS isn't JSON; using the public STUN servers");
    }
  }
  return [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
}
