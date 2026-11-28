/**
 * A stand-in for the web server in front of magenta (Caddy, on maybelle), for
 * checking the real layout on your own machine: one address, where
 * /magentoid/ is the game and everything else is magenta.
 *
 *   node tools/front.mjs            # listens on 5300
 *   GAME=http://127.0.0.1:5210 MAGENTA=http://127.0.0.1:4900 node tools/front.mjs
 *
 * Run the game behind it with MAGENTA_SAME_ORIGIN=1 (and no GATEWAY): here,
 * as in the real thing, the game never sees a request meant for magenta.
 * docs/deploying.md has the two lines of Caddy this imitates.
 */
import http from "node:http";

const game = new URL(process.env.GAME ?? "http://127.0.0.1:5210");
const magenta = new URL(process.env.MAGENTA ?? "http://127.0.0.1:4900");
const PREFIX = "/magentoid";

/** Where a request goes, and the path it has when it gets there: the game never sees the prefix. */
function route(url) {
  if (url === PREFIX) return { to: null, path: `${PREFIX}/` }; // a redirect, so relative addresses in the page work
  if (url.startsWith(`${PREFIX}/`)) return { to: game, path: url.slice(PREFIX.length) };
  return { to: magenta, path: url };
}

const front = http.createServer((req, res) => {
  const { to, path } = route(req.url);
  if (!to) return void res.writeHead(308, { location: path }).end();
  const onward = http.request({ host: to.hostname, port: to.port, path, method: req.method, headers: req.headers }, (answer) => {
    res.writeHead(answer.statusCode, answer.headers);
    answer.pipe(res);
  });
  onward.on("error", () => res.writeHead(502).end("nobody answered behind the front"));
  req.pipe(onward);
});

// A WebSocket starts as an ordinary request asking to "upgrade". Pass the asking on, then join the two ends.
front.on("upgrade", (req, socket, head) => {
  const { to, path } = route(req.url);
  if (!to) return socket.destroy();
  const onward = http.request({ host: to.hostname, port: to.port, path, method: req.method, headers: req.headers });
  onward.on("upgrade", (answer, upstream, upstreamHead) => {
    const headers = Object.entries(answer.headers).map(([name, value]) => `${name}: ${value}`).join("\r\n");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers}\r\n\r\n`);
    if (upstreamHead.length) socket.write(upstreamHead);
    if (head.length) upstream.write(head);
    upstream.pipe(socket).pipe(upstream);
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  onward.on("error", () => socket.destroy());
  onward.end();
});

const port = Number(process.env.FRONT_PORT ?? 5300);
front.listen(port, () => console.log(`the front is at http://localhost:${port}: ${PREFIX}/ is the game, the rest is magenta`));
