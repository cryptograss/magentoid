import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import express from "express";

/**
 * A stand-in for magenta: enough of it to build and test the game without
 * touching the real one, and without anybody's real sign-in.
 *
 * It answers the same addresses in the same shapes as magenta does (the ones
 * server/magenta.ts and client/magenta.ts ask), and keeps the same rules where
 * the game leans on them: you must be signed in to write, a write needs the
 * anti-forgery token, voice memos are paced at six a minute, and a memo sent
 * when voice has spent its day's budget is kept but refused, with its address
 * in the refusal.
 *
 * Signing in here is a link: /standin/signin/justin. There are no passwords,
 * because there is nothing here worth protecting. It never transcribes
 * anything either: a memo's "transcript" just says that it was heard.
 *
 * Two more links are switches for the playtest: /standin/voice/spent and
 * /standin/voice/back spend voice's budget and give it back, and
 * /standin/memos lists every recording uploaded.
 *
 * The shapes were copied from magenta's own code and answers on 28 Nov 2026
 * (magenta commits 8fbf37f and 732178a). If magenta's change, change these to match.
 */

interface Turn {
  id: string;
  sender: string;
  is_human: boolean;
  created_at: string;
  text: string;
  block: number;
}

const EMERGENTS = new Set(["magent", "re", "blu"]);
/** magenta's own pace for voice: memos and read-alouds together (views_auth.VOICE_PER_MINUTE). */
const VOICE_PER_MINUTE = 6;
/** What magenta says once voice has spent its day (services/voice.check_budget). */
export const VOICE_SPENT = "voice has spent its $10.00 for today; it starts again at midnight UTC";

export function standIn() {
  let block = 26_510_000;
  const moods = [
    { slug: "general", title: "general", description: "all the things.", thread_of: null as string | null, archived: false },
    { slug: "magentoid", title: "magentoid", description: "a game for walking the Moods", thread_of: null, archived: false },
    { slug: "ops", title: "ops", description: "", thread_of: null, archived: false },
    { slug: "ops.backups", title: "backups", description: "", thread_of: "ops", archived: false },
    { slug: "blogish", title: "blogish", description: "", thread_of: null, archived: true },
  ];
  const turns = new Map<string, Turn[]>(moods.map((mood) => [mood.slug, []]));
  const busy = new Map<string, { emergent: string; doing: string }[]>();
  const media = new Map<string, Buffer>();
  const memoTimes = new Map<string, number[]>();
  const events: any[] = [];
  /** Every recording uploaded, once for each time it was uploaded, for tests to look at. */
  const memos: { who: string; mood: string; seconds: number; bytes: number; sha: string }[] = [];
  /** The recordings "Scribe" is writing the words of: those uploaded while voice had budget. */
  const hearing = new Set<string>();
  let voiceSpent = false;

  function say(slug: string, who: string, text: string): Turn {
    const turn: Turn = { id: randomUUID(), sender: who, is_human: !EMERGENTS.has(who), created_at: new Date().toISOString(), text, block: block++ };
    turns.get(slug)!.push(turn);
    return turn;
  }

  const app = express();
  const signedIn = (req: express.Request) => /(?:^|;\s*)mood_device=standin-([\w-]+)/.exec(req.headers.cookie ?? "")?.[1] ?? null;
  /** Django's rule, near enough: the X-CSRFToken header has to match the csrftoken cookie. */
  const forged = (req: express.Request) => {
    const cookie = /(?:^|;\s*)csrftoken=([\w-]+)/.exec(req.headers.cookie ?? "")?.[1];
    return !cookie || req.headers["x-csrftoken"] !== cookie;
  };
  const moodOr404 = (req: express.Request, res: express.Response) => {
    const slug = String(req.params.slug);
    if (turns.has(slug)) return slug;
    res.status(404).json({ error: "no such Mood" });
    return null;
  };

  app.get("/standin/signin/:name", (req, res) => {
    res.cookie("mood_device", `standin-${req.params.name}`, { httpOnly: true, sameSite: "lax" });
    res.cookie("csrftoken", randomUUID().replace(/-/g, ""), { sameSite: "lax" });
    res.redirect("/");
  });
  app.get("/standin/signout", (_, res) => {
    res.clearCookie("mood_device");
    res.redirect("/");
  });
  app.get("/standin/voice/:budget", (req, res) => {
    voiceSpent = req.params.budget === "spent";
    res.json({ spent: voiceSpent });
  });
  app.get("/standin/memos", (_, res) => res.json({ memos }));

  app.get("/api/auth/me/", (req, res) => res.json({ name: signedIn(req) }));
  app.get("/api/block/", (_, res) => res.json({ height: block, at: new Date().toISOString(), seconds: 12 }));

  app.get("/api/moods/", (_, res) => {
    res.json({
      moods: moods.map((mood) => {
        const said = turns.get(mood.slug)!;
        const last = (human: boolean) => said.filter((turn) => turn.is_human === human).at(-1);
        const heat = (human: boolean) => ({
          day: said.filter((turn) => turn.is_human === human).length,
          warm: said.filter((turn) => turn.is_human === human).length,
          last_at: last(human)?.created_at ?? null,
          last_by: last(human)?.sender ?? null,
        });
        return {
          ...mood,
          message_count: said.length,
          eth_blockheight: 26_115_109,
          last_at: said.at(-1)?.created_at ?? null,
          participants: [...new Set(said.map((turn) => turn.sender))].sort(),
          temperature: { humans: heat(true), emergents: heat(false) },
        };
      }),
      people: [...["justin", "skyler", "fibonacci"].map((name) => ({ name, is_human: true })), ...[...EMERGENTS].map((name) => ({ name, is_human: false }))],
      groups: [],
    });
  });

  app.get("/api/moods/live/", (_, res) => {
    res.json({
      moods: Object.fromEntries(
        moods.map((mood) => [
          mood.slug,
          { said: turns.get(mood.slug)!.at(-1)?.created_at ?? null, activities: busy.get(mood.slug) ?? [], typing: [], recording: [] },
        ]),
      ),
    });
  });

  app.get("/api/moods/recent/", (_, res) => {
    const all = [...turns.entries()].flatMap(([slug, said]) => said.map((turn) => ({ turn, slug })));
    all.sort((a, b) => (a.turn.created_at < b.turn.created_at ? 1 : -1));
    res.json({
      events: all.slice(0, 30).map(({ turn, slug }) => ({
        kind: turn.is_human ? "said" : "answered",
        at: turn.created_at,
        mood: slug,
        who: turn.sender,
        id: turn.id,
        text: turn.text.slice(0, 140),
        title: slug,
      })),
    });
  });

  app.get("/api/moods/:slug/turns/", (req, res) => {
    const slug = moodOr404(req, res);
    if (!slug) return;
    let said = turns.get(slug)!;
    const after = said.findIndex((turn) => turn.id === req.query.after);
    const before = said.findIndex((turn) => turn.id === req.query.before);
    // As magenta does: an `after` it doesn't know means "everything".
    if (req.query.after && after >= 0) said = said.slice(after + 1);
    if (req.query.before && before >= 0) said = said.slice(0, before);
    const limit = Math.min(Number(req.query.limit) || 400, 400);
    const page = req.query.after ? said : said.slice(-limit);
    res.json({ turns: page, steps: [], quiet: [], thoughts: [], compactions: [], events: slug === "ops" ? events : [], has_earlier: page.length < said.length });
  });

  app.get("/api/moods/:slug/todo/", (req, res) => {
    if (!moodOr404(req, res)) return;
    res.json({
      items: [
        { task: "Walk the caverns and say what feels wrong", who: ["fibonacci"], type: "review", link: "https://example.org/", done: false },
        { task: "Something finished", who: ["justin"], type: "merge", link: "", done: true },
      ],
      types: { review: ["👀", "review", ""], merge: ["🪢", "merge", ""] },
    });
  });

  app.get("/api/moods/:slug/humans/", (req, res) => {
    const slug = moodOr404(req, res);
    if (!slug) return;
    const here = new Map<string, string>();
    for (const turn of turns.get(slug)!) if (turn.is_human) here.set(turn.sender, turn.created_at);
    res.json({ here: [...here].map(([name, at]) => ({ name, at })).reverse(), elsewhere: [] });
  });

  // Writing: only for somebody signed in, and only with the anti-forgery token, as on magenta.
  app.post("/api/moods/:slug/memo/", express.raw({ type: () => true, limit: "30mb" }), (req, res) => {
    const who = signedIn(req);
    if (!who) return void res.status(401).json({ error: "sign in to write" });
    if (forged(req)) return void res.status(403).json({ error: "CSRF verification failed" });
    const slug = moodOr404(req, res);
    if (!slug) return;
    const recent = (memoTimes.get(who) ?? []).filter((at) => Date.now() - at < 60_000);
    if (recent.length >= VOICE_PER_MINUTE) return void res.status(429).json({ error: "slow down" });
    memoTimes.set(who, [...recent, Date.now()]);
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (body.length < 200) return void res.status(400).json({ error: "not a recording this understands (WebM, Ogg, MP4, MP3 or WAV)" });
    const sha = createHash("sha256").update(body).digest("hex");
    media.set(sha, body);
    memos.push({ who, mood: slug, seconds: Number(req.query.seconds) || 0, bytes: body.length, sha });
    const url = `/moods/media/${sha}.webm`;
    // As magenta does once voice has spent its day: the recording is kept, nothing transcribes it, and the
    // refusal says where it is. (A plain "slow down", above, is the same status with no address.)
    if (voiceSpent) return void res.status(429).json({ error: VOICE_SPENT, url, sha });
    hearing.add(sha);
    res.status(201).json({ url, sha, mime: "audio/webm" });
  });

  app.post("/api/moods/:slug/say/", express.json(), (req, res) => {
    const who = signedIn(req);
    if (!who) return void res.status(401).json({ error: "sign in to write" });
    if (forged(req)) return void res.status(403).json({ error: "CSRF verification failed" });
    const slug = moodOr404(req, res);
    if (!slug) return;
    let text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    if (!text) return void res.status(400).json({ error: "nothing to say" });
    // The real magenta has Scribe write a memo's words after its link, if it's a memo Scribe is hearing; one
    // it never heard is posted as written. This one only says a memo was heard.
    const memo = /🎙 \[(?:voice memo|audio)[^\]]*\]\(\/moods\/media\/([0-9a-f]{64})\.[a-z0-9]+\)/.exec(text);
    if (memo && hearing.has(memo[1])) text = `${text}\n\n(the stand-in heard ${who}, but it can't transcribe)`;
    res.status(201).json({ id: say(slug, who, text).id });
  });

  app.get("/moods/media/:file", (req, res) => {
    const found = media.get(String(req.params.file).split(".")[0]);
    if (!found) return void res.status(404).end();
    res.type("audio/webm").send(found);
  });

  return {
    app,
    moods,
    memos,
    events,
    say,
    /** Spend voice's budget for the day, or give it back. */
    setVoiceSpent(spent: boolean) {
      voiceSpent = spent;
    },
    /** Set which emergents are at work in a Mood. */
    setBusy(slug: string, working: { emergent: string; doing: string }[]) {
      busy.set(slug, working);
    },
    /** Start answering on a port (0 picks a free one). */
    listen(port = 0): Promise<{ url: string; close: () => Promise<void> }> {
      return new Promise((resolve) => {
        const listening: Server = app.listen(port, "127.0.0.1", () => {
          const address = listening.address();
          const at = typeof address === "object" && address ? address.port : port;
          resolve({ url: `http://127.0.0.1:${at}`, close: () => new Promise((done) => listening.close(() => done())) });
        });
      });
    },
  };
}

export type StandIn = ReturnType<typeof standIn>;
