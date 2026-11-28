import { defineRoom, defineServer, matchMaker } from "colyseus";
import { WebSocketTransport } from "@colyseus/ws-transport";
import type { Application, Request, Response } from "express";
import { CavernRoom } from "./CavernRoom";
import { config } from "./config";
import { gateway } from "./gateway";
import { Keeper } from "./keeper";
import { httpMagenta } from "./magenta";
import { Releases } from "./releases";
import { Tickets } from "./tickets";

/**
 * The server's front door.
 *
 * It does two jobs on one address. It runs the caverns (the Colyseus rooms),
 * and it answers a few plain questions a browser asks before it walks into
 * one, all under /game/: who am I, what's the map, what can be put on.
 *
 * In development Vite runs this for us (vite.config.ts), so the game's pages
 * and the server share an address there too.
 */

const magenta = httpMagenta(config.magentaUrl, config.pickipediaUrl);
const keeper = new Keeper(magenta);
const tickets = new Tickets();
const releases = new Releases(config.pickipediaUrl, config.ipfsGateway);

CavernRoom.house = { keeper, tickets, releases, openHouse: config.openHouse };

/** What a browser is told when it first arrives. */
export interface Hello {
  /** Who magenta says this browser is signed in as, or null for a guest. */
  me: string | null;
  /** Proof of that, to show at each cavern (tickets.ts). */
  ticket: string | null;
  openHouse: boolean;
  /** Whether magenta is at this same address, so the browser can write to it. */
  sameOrigin: boolean;
  /** Where to find magenta, PickiPedia and the Releases, for links and pictures. */
  magenta: string;
  pickipedia: string;
  ipfs: string;
  ice: typeof config.iceServers;
}

/** What the map is drawn from. */
export interface MapNow {
  atlas: Keeper["atlas"];
  /** By Mood: how lively it's been, and who spoke last. */
  moods: Record<string, { warmth: number; lastBy: string | null; lastAt: string | null }>;
  /** By cavern: the travellers in it right now. `known`: signed in to magenta, so the name is really theirs. */
  here: Record<string, { name: string; known: boolean }[]>;
  /** By Mood: the emergents at work in it right now. */
  busy: Record<string, { emergent: string; doing: string }[]>;
  block: number | null;
}

function routes(app: Application) {
  app.get("/game/health", (_: Request, res: Response) => void res.json({ ok: true }));

  app.get("/game/hello", async (req: Request, res: Response) => {
    // Only when magenta is at this address does a browser's cookie mean anything to it.
    const me = config.sameOrigin ? await magenta.me(req.headers.cookie ?? "").catch(() => null) : null;
    const hello: Hello = {
      me,
      ticket: me ? tickets.issue(me) : null,
      openHouse: config.openHouse,
      sameOrigin: config.sameOrigin,
      magenta: config.magentaForBrowsers,
      pickipedia: config.pickipediaUrl,
      ipfs: config.ipfsGateway,
      ice: config.iceServers,
    };
    res.set("Cache-Control", "no-store").json(hello);
  });

  app.get("/game/atlas", async (_: Request, res: Response) => {
    try {
      const atlas = await keeper.freshAtlas();
      const rooms = await matchMaker.query({ name: "cavern" });
      const here: MapNow["here"] = {};
      for (const room of rooms) if (room.metadata?.cavern) here[room.metadata.cavern] = room.metadata.here ?? [];
      const now: MapNow = {
        atlas,
        moods: Object.fromEntries([...keeper.moods].map(([slug, mood]) => [slug, { warmth: mood.warmth, lastBy: mood.lastBy, lastAt: mood.lastAt }])),
        here,
        busy: Object.fromEntries(Object.entries(keeper.live).filter(([, live]) => live.busy.length).map(([slug, live]) => [slug, live.busy])),
        block: keeper.block,
      };
      res.set("Cache-Control", "no-store").json(now);
    } catch (error) {
      res.status(503).json({ error: `magenta isn't answering, so there's no map: ${(error as Error).message}` });
    }
  });

  app.get("/game/releases", async (_: Request, res: Response) => void res.json({ releases: await releases.all() }));

  if (config.gateway) app.use(gateway(config.magentaUrl));
}

/**
 * The biggest single message a browser may send. Colyseus's own limit is 4 KB,
 * and the note two browsers swap to set up a call (its "SDP") is often bigger:
 * with the limit left alone, starting a screen share would disconnect you.
 */
const MAX_MESSAGE_BYTES = 256 * 1024;

export const server = defineServer({
  transport: new WebSocketTransport({ maxPayload: MAX_MESSAGE_BYTES }),
  rooms: {
    // One room for each cavern: joining "cavern" with { cavern: "ops" } finds the room for #ops, or makes it.
    cavern: defineRoom(CavernRoom).filterBy(["cavern"]),
  },
  express: routes,
});
