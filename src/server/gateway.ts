import type { NextFunction, Request, Response } from "express";

/**
 * For working on the game on your own machine: pass magenta's own paths
 * through to a stand-in magenta, so the browser sees one address that is both
 * the game and magenta, as it does in the real deployment.
 *
 * It passes cookies along, which is the point: that's how the stand-in knows
 * who is signed in. And that's why it only ever points at this machine. Aimed
 * at the real magenta, it would be a stranger's server carrying people's
 * sign-ins, which is exactly what nobody should be taught to trust.
 */

const PASSED_THROUGH = /^\/(api|moods|standin)\//;
const THIS_MACHINE = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function gateway(upstream: string) {
  if (!THIS_MACHINE.has(new URL(upstream).hostname)) {
    throw new Error(`GATEWAY=1 passes sign-in cookies along, so MAGENTA_URL must be a stand-in on this machine, not ${upstream}`);
  }
  return async (req: Request, res: Response, next: NextFunction) => {
    if (!PASSED_THROUGH.test(req.path)) return next();
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const headers: Record<string, string> = {};
      for (const name of ["cookie", "content-type", "x-csrftoken", "range"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const answer = await fetch(`${upstream}${req.originalUrl}`, {
        method: req.method,
        headers,
        body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks),
        redirect: "manual",
      });
      res.status(answer.status);
      for (const name of ["content-type", "location", "accept-ranges", "content-range"]) {
        const value = answer.headers.get(name);
        if (value) res.setHeader(name, value);
      }
      const cookies = answer.headers.getSetCookie();
      if (cookies.length) res.setHeader("set-cookie", cookies);
      res.end(Buffer.from(await answer.arrayBuffer()));
    } catch (error) {
      res.status(502).json({ error: `the stand-in magenta didn't answer: ${(error as Error).message}` });
    }
  };
}
