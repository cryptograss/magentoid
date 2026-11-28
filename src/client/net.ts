import { Client, type Room } from "@colyseus/sdk";
import type { Welcome } from "../server/CavernRoom";
import type { CavernState } from "../server/state";

/**
 * The line to the server: which cavern's room this browser is in, and
 * everything said over it.
 *
 * There's one room at a time. Walking through a tunnel leaves one and joins
 * the next, and the parts of the game that listen for messages ("news",
 * "rtc") don't need to know: they tell the link once what they listen for,
 * and it sets that up again in every room.
 */
export class Link {
  room: Room | null = null;
  welcome: Welcome | null = null;
  /** Called when the connection drops without our asking. */
  onLost: () => void = () => {};

  private readonly client: Client;
  private listeners = new Map<string, (message: any) => void>();
  private watchers: (() => void)[] = [];
  /** How far the server's clock is ahead of this browser's, in milliseconds. */
  private ahead = 0;
  private quickest = Infinity;

  constructor(endpoint: string) {
    this.client = new Client(endpoint);
  }

  /** What everyone in the cavern can see: who's here, and what's showing. */
  get state(): CavernState | null {
    return (this.room?.state as CavernState | undefined) ?? null;
  }

  /** Listen for one kind of message, in this cavern and every one after it. */
  on(type: string, listener: (message: any) => void) {
    this.listeners.set(type, listener);
    this.room?.onMessage(type, listener);
  }

  /**
   * Be told whenever what the room says has changed (somebody moved, joined
   * the circle, lost their microphone), in this cavern and every one after it.
   * It's told as the change arrives, not when the next picture is drawn: a
   * browser draws nothing while its tab is hidden, and a call goes on.
   */
  onChange(watcher: () => void) {
    this.watchers.push(watcher);
  }

  send(type: string, message?: unknown) {
    this.room?.send(type, message);
  }

  /** The server's clock, as near as this browser can tell. A film's place is reckoned from it (world/show.ts). */
  now(): number {
    return Date.now() + this.ahead;
  }

  /** Walk into a cavern: leave the room we're in, join that one, and wait to be welcomed. */
  async enter(cavern: string, who: { from: string | null; ticket: string | null; name: string }): Promise<Welcome> {
    const leaving = this.room;
    this.room = null;
    if (leaving) {
      leaving.removeAllListeners();
      await leaving.leave(true).catch(() => undefined);
    }

    const room = await this.client.joinOrCreate("cavern", { cavern, ...who });
    for (const [type, listener] of this.listeners) room.onMessage(type, listener);
    room.onStateChange(() => {
      for (const watcher of this.watchers) watcher();
    });
    const welcomed = new Promise<Welcome>((resolve) => room.onMessage("welcome", resolve));
    room.onMessage("time", (answer: { asked: number; now: number }) => this.setClock(answer));
    room.onLeave(() => {
      if (this.room !== room) return; // we left on purpose
      this.room = null;
      this.onLost();
    });

    room.send("hello");
    this.welcome = await welcomed;
    this.room = room;
    // Ask the time a few times and trust the quickest answer: it spent least time on the road.
    for (let i = 0; i < 4; i++) setTimeout(() => room.send("time", performance.now()), i * 700);
    return this.welcome;
  }

  private setClock({ asked, now }: { asked: number; now: number }) {
    const trip = performance.now() - asked;
    if (trip >= this.quickest) return;
    this.quickest = trip;
    this.ahead = now + trip / 2 - Date.now();
  }
}
