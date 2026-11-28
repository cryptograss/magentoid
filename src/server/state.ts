import { schema, t, type SchemaType } from "@colyseus/schema";

/**
 * What everyone in a cavern needs to see change: who's here and where, and
 * (in the Magic Lantern) what's showing.
 *
 * Colyseus watches these objects and sends every change to every browser in
 * the room. Only the server writes to them. A browser reads them and draws,
 * and when its traveller does something it *asks* the server (CavernRoom.ts).
 *
 * The cavern itself isn't here: its walls never change, and each browser
 * works them out for itself (world/cavern.ts). Nor is the Mood's talk, which
 * is sent as messages, since it's long and only ever added to.
 *
 * Every field has a default. A field without one starts out `undefined`, and
 * `undefined + 1` is NaN: that's how, in an earlier Magentoid, the first
 * travellers walked off the map.
 */

export const Player = schema(
  {
    name: t.string().default(""),
    /** Signed in to magenta, so the name is really theirs. A guest's is only what they typed. */
    known: t.boolean().default(false),
    x: t.number().default(0),
    z: t.number().default(0),
    /** Which way they face, in radians. */
    facing: t.number().default(0),
    /** In the circle: connected to the cavern's call. */
    voice: t.boolean().default(false),
    /**
     * Has a microphone the room lets be heard. Without it they only listen:
     * every other browser plays nobody who hasn't one (client/voice/call.ts).
     */
    mic: t.boolean().default(false),
    speaking: t.boolean().default(false),
    /** The bench they're sitting on in the Magic Lantern, or -1. */
    seat: t.number().default(-1),
  },
  "Player",
);
export type Player = SchemaType<typeof Player>;

/** What's on in the Magic Lantern. world/show.ts explains each field, and how browsers keep time from them. */
export const Showing = schema(
  {
    kind: t.string().default(""),
    src: t.string().default(""),
    title: t.string().default(""),
    poster: t.string().default(""),
    page: t.string().default(""),
    audio: t.boolean().default(false),
    by: t.string().default(""),
    playing: t.boolean().default(false),
    position: t.number().default(0),
    at: t.number().default(0),
  },
  "Showing",
);
export type Showing = SchemaType<typeof Showing>;

export const CavernState = schema(
  {
    /** By session id: Colyseus gives each connection one. */
    players: t.map(Player),
    show: Showing,
  },
  "CavernState",
);
export type CavernState = SchemaType<typeof CavernState>;
