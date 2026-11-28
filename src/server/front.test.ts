import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "node:http";
import { gateway } from "./gateway";
import { VOICE_SPENT, standIn } from "./standin";

/**
 * The stand-in magenta has to keep magenta's rules about writing, or a test
 * that passes against it proves nothing about the real one. And the gateway
 * has to carry a sign-in to it and nowhere else.
 */
describe("the stand-in magenta, through the gateway", () => {
  const magenta = standIn();
  let closeMagenta: () => Promise<void>;
  let front: Server;
  let at: string;
  const justin = { Cookie: "mood_device=standin-justin; csrftoken=abc123", "X-CSRFToken": "abc123" };
  const recording = Buffer.alloc(900, 7);

  beforeAll(async () => {
    const listening = await magenta.listen();
    closeMagenta = listening.close;
    const app = express();
    app.use(gateway(listening.url));
    app.get("/game/health", (_, res) => void res.json({ ok: true }));
    await new Promise<void>((resolve) => (front = app.listen(0, "127.0.0.1", () => resolve())));
    at = `http://127.0.0.1:${(front.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    await new Promise((resolve) => front.close(resolve));
    await closeMagenta();
  });

  it("carries a sign-in through, and leaves the game's own addresses alone", async () => {
    expect(await (await fetch(`${at}/api/auth/me/`, { headers: justin })).json()).toEqual({ name: "justin" });
    expect(await (await fetch(`${at}/api/auth/me/`)).json()).toEqual({ name: null });
    expect(await (await fetch(`${at}/game/health`)).json()).toEqual({ ok: true });
    const signIn = await fetch(`${at}/standin/signin/skyler`, { redirect: "manual" });
    expect(signIn.headers.getSetCookie().join(";")).toMatch(/mood_device=standin-skyler.*HttpOnly/i);
  });

  it("only ever points at this machine", () => {
    expect(() => gateway("https://magenta.cryptograss.live")).toThrow(/stand-in on this machine/);
    expect(() => gateway("http://127.0.0.1:4900")).not.toThrow();
  });

  it("lets nobody write who isn't signed in, or who hasn't the anti-forgery token", async () => {
    const say = (headers: Record<string, string>) => fetch(`${at}/api/moods/ops/say/`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify({ text: "hello" }) });
    expect((await say({})).status).toBe(401);
    expect((await say({ Cookie: "mood_device=standin-justin; csrftoken=abc123" })).status).toBe(403);
    expect((await say({ ...justin, "X-CSRFToken": "wrong" })).status).toBe(403);
    expect((await say(justin)).status).toBe(201);
    expect((await fetch(`${at}/api/moods/ops/memo/?seconds=2`, { method: "POST", body: new Uint8Array(recording) })).status).toBe(401);
  });

  it("keeps a memo, posts it with words after its link, and paces memos at six a minute", async () => {
    const memo = (bytes: Buffer) => fetch(`${at}/api/moods/ops/memo/?seconds=3.5`, { method: "POST", headers: { ...justin, "Content-Type": "audio/webm" }, body: new Uint8Array(bytes) });
    const first = await memo(recording);
    expect(first.status).toBe(201);
    const { url } = (await first.json()) as { url: string };
    expect(url).toMatch(/^\/moods\/media\/[0-9a-f]{64}\.webm$/);
    expect(Buffer.from(await (await fetch(`${at}${url}`)).arrayBuffer()).equals(recording)).toBe(true);

    const said = await fetch(`${at}/api/moods/ops/say/`, { method: "POST", headers: { ...justin, "Content-Type": "application/json" }, body: JSON.stringify({ text: `🎙 [voice memo · 0:04 · in the circle](${url})` }) });
    expect(said.status).toBe(201);
    const turns = ((await (await fetch(`${at}/api/moods/ops/turns/`)).json()) as { turns: { text: string; sender: string }[] }).turns;
    expect(turns.at(-1)).toMatchObject({ sender: "justin" });
    expect(turns.at(-1)!.text).toMatch(/^🎙 \[voice memo · 0:04 · in the circle\]\(\/moods\/media\/[0-9a-f]{64}\.webm\)\n\n\(the stand-in heard justin/);

    for (let i = 0; i < 5; i++) expect((await memo(Buffer.alloc(900, i))).status).toBe(201);
    const seventh = await memo(Buffer.alloc(900, 99));
    expect(seventh.status).toBe(429);
    expect(await seventh.json()).toEqual({ error: "slow down" });
    expect((await memo(Buffer.alloc(10))).status).toBe(429); // still paced, before it's even looked at
  });

  it("keeps a memo sent when voice has spent its day, says where in its refusal, and posts its link as written", async () => {
    const skyler = { Cookie: "mood_device=standin-skyler; csrftoken=abc123", "X-CSRFToken": "abc123" };
    const memo = (bytes: Buffer) => fetch(`${at}/api/moods/general/memo/?seconds=3.5`, { method: "POST", headers: { ...skyler, "Content-Type": "audio/webm" }, body: new Uint8Array(bytes) });
    const say = (text: string) => fetch(`${at}/api/moods/general/say/`, { method: "POST", headers: { ...skyler, "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const last = async () => ((await (await fetch(`${at}/api/moods/general/turns/`)).json()) as { turns: { text: string }[] }).turns.at(-1)!.text;

    expect(await (await fetch(`${at}/standin/voice/spent`)).json()).toEqual({ spent: true });
    const refused = await memo(Buffer.alloc(900, 42));
    expect(refused.status).toBe(429);
    const body = (await refused.json()) as { error: string; url: string; sha: string };
    expect(body).toEqual({ error: VOICE_SPENT, url: `/moods/media/${body.sha}.webm`, sha: body.sha });
    expect((await fetch(`${at}${body.url}`)).status, "refused, but kept").toBe(200);

    const text = `🎙 [voice memo · 0:04 · in the circle](${body.url})\n\n(not transcribed: ${VOICE_SPENT})`;
    expect((await say(text)).status).toBe(201);
    expect(await last(), "nothing heard it, so nothing is added").toBe(text);

    // With the budget back, a memo is heard again, and an upload is counted each time it's made.
    await fetch(`${at}/standin/voice/back`);
    const heard = (await (await memo(Buffer.alloc(900, 43))).json()) as { url: string };
    await memo(Buffer.alloc(900, 43));
    await say(`🎙 [voice memo · 0:04 · in the circle](${heard.url})`);
    expect(await last()).toMatch(/\(the stand-in heard skyler/);
    const { memos } = (await (await fetch(`${at}/standin/memos`)).json()) as { memos: { who: string; sha: string }[] };
    expect(memos.filter((kept) => kept.who === "skyler").map((kept) => kept.sha === body.sha)).toEqual([true, false, false]);
  });
});
