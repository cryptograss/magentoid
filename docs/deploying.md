# Running it for real

The game is one Node process: it serves its own pages and runs the rooms, on one port. What matters is
**where a browser finds it**.

## Why it belongs at magenta's own address

To speak on the record, or to write in a Mood, your browser has to post to magenta *as you*. magenta knows
you by a cookie, and a browser only sends that cookie to magenta's own address. So the game is served from
there:

```
https://magenta.cryptograss.live/magentoid/     the game
https://magenta.cryptograss.live/…              magenta, as now
```

That's two lines in the web server that already stands in front of magenta (Caddy, on maybelle):

```
magenta.cryptograss.live {
    …
    redir /magentoid /magentoid/
    handle_path /magentoid/* {
        reverse_proxy localhost:15100
    }
    reverse_proxy localhost:3000
}
```

`handle_path` takes the `/magentoid` off before passing a request on, so the game never knows it's there.
The built pages use relative addresses throughout, so one build works here and at an address of its own. A
room's WebSocket goes the same way; Caddy passes those on without being told.

This layout was checked on one machine with `tools/front.mjs` standing in for Caddy and the stand-in for
magenta: `tools/playtest.mjs` passes against it, sign-in, circle, record and all. It has **not** yet run
behind the real Caddy, with the real magenta.

### What that asks you to trust

Served from magenta's address, the game's pages can do in your browser whatever you can do on magenta: that's
what "the same address" means to a browser. The game uses that for two things, both in `src/client/magenta.ts`:
saying something in a Mood, and posting a voice memo. It's the same trust magenta's own pages have, so the
game's code wants the same review before it's deployed there.

The game's *server* is trusted with less. It sees the sign-in cookie on one request (`/game/hello`), passes
that one cookie to magenta to ask whose it is, and keeps nothing.

## The settings

| Setting | For | Default |
|---|---|---|
| `PORT` | The port. **Read when the server is built**, not when it starts: `PORT=15100 npm run build`. | `15100` |
| `MAGENTA_URL` | Where the server asks magenta things. On maybelle, magenta itself: `http://localhost:3000`. | `https://magenta.cryptograss.live` |
| `MAGENTA_SAME_ORIGIN` | `1` when browsers find magenta at the game's own address. Turns sign-in on. | off |
| `MAGENTA_PUBLIC_URL` | Where browsers find magenta, when it *isn't* at the game's address: for links and pictures. | `MAGENTA_URL` |
| `OPEN_HOUSE` | `1` lets guests speak and put any link on the screen. For a preview, where nobody can sign in. | off |
| `PICKIPEDIA_URL` | Where the list of Releases is. | `https://pickipedia.xyz` |
| `IPFS_GATEWAY` | Where Releases are served from. | `https://ipfs.delivery-kid.cryptograss.live` |
| `ICE_SERVERS` | How browsers find a path to each other for a call, as JSON. See "Calls", below. | two public STUN servers |
| `GATEWAY` | `1` to pass magenta's paths to a stand-in on this machine. Development only. | off |

There are no secrets among them. The server needs none.

On maybelle, `MAGENTA_URL=http://localhost:3000` reaches magenta without going out and back through Caddy. If
magenta only answers to its own name, the server's requests need that name on them; that's a thing to check
when it's first deployed.

## The three ways to run it

**For real**, behind Caddy at magenta's address:

```
PORT=15100 npm run build
MAGENTA_SAME_ORIGIN=1 MAGENTA_URL=http://localhost:3000 npm start
```

or the same as a container: see the `Dockerfile`.

**A preview**, at an address of its own (as on hunter, `magentoid0.hunter.cryptograss.live`):

```
PORT=15100 npm run build
OPEN_HOUSE=1 npm start
```

Nobody can be signed in there, so everyone's a guest, guests may do everything, and nothing said is recorded.
The game says so at the door.

**On your own machine**, with a stand-in for magenta: see [how-its-built.md](how-its-built.md).

## What it asks of magenta

All public reads, with `User-Agent: magentoid (the caverns under magenta)`:

| Asked | How often | Weight |
|---|---|---|
| `/api/moods/live/` | every 3 s, while anybody's in any cavern | light: magenta answers it from memory |
| `/api/moods/` | every 2 min, while anybody's down here | 38 KB |
| `/api/block/` | every 24 s, while anybody's down here | light |
| `/api/moods/<slug>/turns/?limit=400` | once when a cavern is first walked into, and again if it's been empty ten minutes | **heavy**: 200 to 400 KB, 3.5 s of magenta's time |
| `/api/moods/<slug>/turns/?after=<id>` | when something new is said in a cavern with somebody in it | 10 to 20 KB, about 1.3 s |
| `/api/moods/<slug>/todo/` and `/humans/` | every 2 min for each cavern with somebody in it | about 1.5 s together |
| `/api/moods/recent/` | when anything is said anywhere, while somebody's in the Hollow | 8 KB |

The heavy ones go one at a time. The cost that could be cut is the first read of each cavern: most of those
400 items are an emergent's steps, which the game throws away. An option on magenta's side to send only what
was said would make it a tenth the size.

And from each browser, straight to magenta, only when that person is signed in and does something:
`/api/moods/<slug>/say/` when they write, `/api/moods/<slug>/memo/` then `/say/` for each thing they say aloud
on the record. Memos are held to five a minute for the whole browser, whichever circles it's been in, under
magenta's own limit of six.

Each recording is uploaded once. When magenta refuses, the browser asks again only where asking again can
help: every ten seconds after "slow down", and every five to thirty seconds while magenta isn't answering.
Signed out, refused outright, or told the memo is stored but won't be transcribed, it doesn't ask again
([how-its-built.md](how-its-built.md), "When magenta says no").

## Calls

Voices and shared screens go straight between browsers. To find a path to each other they ask a STUN server
"what's my address from outside?". The default is two public ones (Google's and Cloudflare's), which learn a
caller's address and nothing else.

That's enough between most home networks. It isn't enough from some phone networks and offices, where two
browsers can't reach each other at all without a relay (a TURN server) in the middle. **We don't run one.**
Until we do, some pairs of people won't hear each other, and the game can't tell them why.
[coturn](https://github.com/coturn/coturn) is the usual one to run; it needs a UDP port open to the world and
a shared secret in the vault. Then:

```
ICE_SERVERS='[{"urls":"stun:turn.cryptograss.live:3478"},{"urls":"turn:turn.cryptograss.live:3478","username":"…","credential":"…"}]'
```

A relay's password given this way reaches every browser, so it wants to be the short-lived kind coturn can
issue, not a fixed one. That's a piece of work for when there's a relay to point at.

Each browser connects to every other in the circle, which suits a handful. Past eight or so in one cavern, or
for a shared screen with a big audience, a media server in the middle (LiveKit, say) is the next step.
`src/client/voice/mesh.ts` is the part it would replace.
