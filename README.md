# Magentoid

The caverns under [magenta](https://magenta.cryptograss.live/).

Every Mood of magenta is a cavern down here. You carry a lantern. Walk into a cavern and its Mood is being
said beside you as it happens; sit by its fire and talk with whoever else walked in; find the Magic Lantern and
watch something together.

![The Hollow: a fire, a pool, and a traveller with a lantern](docs/the-hollow.png)

## What's down here

- **The Hollow**, in the middle. Every Mood opens onto it, and whatever is said anywhere in magenta echoes
  there. Each tunnel has its Mood's name over it and glows brighter the more that's been said in there lately,
  in the colour of whoever spoke last.
- **A cavern for every Mood**, and a grotto off it for each of its threads. Nobody draws them: they're worked
  out from magenta's own list of Moods, so a Mood started in magenta has a tunnel within a couple of minutes.
  A Mood with more said in it is a bigger cave. The way back is always the tunnel at the bottom of the screen.
- **The Mood's talk**, down the side of the screen, live. Beside it, what else is known lately: who's spoken,
  what's to do, what's been merged and deployed, which threads it has.
- **Emergents at work.** When magent, blu or re is working in a Mood, a light in its colour hangs by that
  cavern's fire and says what it's doing. The fire leaps when anybody says something in the Mood.
- **The circle**: each cavern's call. Join it and you're talking with everyone else in it, browser to browser.
  In a Mood's cavern, signed in to magenta, **what you say is written into the Mood as you say it**, under
  your name, with the recording. The emergents read it like anything else there. See "The record", below.
- **The Magic Lantern**: a cavern with a screen. Put on a Release (the films and songs people here have
  published), a YouTube video, a stream, a file, or your own screen, and everyone there sees the same moment
  of it. Anyone can pause it or move it, for everyone.
- **The map** (M): every cavern, who's in it, which emergents are at work where, and who spoke last. Press a
  row to go there. It's magenta's list of Moods, as places.

![#magentoid: two travellers in the circle, magent's light by the fire, and voice memos arriving in the talk](docs/the-circle.png)

## The record

A Mood is public, and so is what's said aloud in its cavern. The rules, which the room lays down
(`src/server/CavernRoom.ts`), every browser keeps (`src/client/voice/`), and the game says to you before you
first join a circle:

- **Signed in to magenta, in a Mood's cavern: you're on the record.** Your own browser records your own
  microphone, cuts it into one memo for each thing you say, and posts each to the Mood as you, exactly as the
  microphone button on magenta's page does. magenta keeps the recording and writes out the words. A red dot
  stays on the screen for as long as it's so.
- **Not signed in: you can listen there, not speak.** A record with holes in it is worse than none. A guest's
  name always starts with "~", so nobody takes a guest for somebody magenta knows. And everyone's browser
  plays only those the room has given a microphone, so a guest isn't heard even if their browser sends sound.
- **The Hollow and the Magic Lantern keep no record.** Anyone may speak there, and nothing is kept.
- **Muted, nothing is sent and nothing is recorded.** Leave the circle or the cavern and it stops.
- **If magenta stops taking what you say, your microphone goes off**, for everyone, until you join again.
  Where it can, the Mood gets a line saying that something was said and not written down. A memo magenta keeps
  but can't transcribe (its voice budget for the day is spent) is posted as a recording, without words.
- **A name said aloud counts as one typed.** Signed in to magenta with your SSH key, "Magent, …" wakes magent
  to answer. Signed in through PickiPedia, it wakes nobody.

"Join the circle of every cavern I walk into" is an option, off until you turn it on.

## Getting about

| | |
|---|---|
| Arrow keys, or W A S D | walk (on a phone: drag a thumb across the cave) |
| M | the map |
| T | open or close the Mood's talk |
| Enter | write in the Mood (signed in) |
| V | join or leave the circle |
| Space | mute |
| P | in the Magic Lantern: put something on |
| E | in the Magic Lantern: sit on a bench and watch, or stand up |
| H | help |

A link can name a cavern: `…/#ops` walks straight into #ops.

## Running it

It needs Node 22.

```
npm install
npm run standin        # a stand-in for magenta, on port 4900
GATEWAY=1 MAGENTA_URL=http://127.0.0.1:4900 npm run dev
```

Then open http://localhost:15100/. To be somebody, open http://localhost:15100/standin/signin/justin first.

```
npm test               # the rules, the server with a stand-in magenta behind it
npm run check          # the types
```

[docs/how-its-built.md](docs/how-its-built.md) walks through the code in the order to read it.
[docs/deploying.md](docs/deploying.md) says how it's run for real, and what it asks of magenta.

## What it's built with

[Three.js](https://threejs.org/) draws it, [Colyseus](https://colyseus.io/) keeps everyone in the same cave,
[hls.js](https://github.com/video-dev/hls.js) plays the streams, and the browsers' own WebRTC carries the
voices. TypeScript throughout, [Vite](https://vite.dev/) to build, [Vitest](https://vitest.dev/) to test.

Nothing is drawn from a file. The rock, the fires and the travellers are made of plain flat-coloured shapes, by
code, in the manner of the old polygon adventures. So there's nothing to license and nothing an image model
made. The only music is what people put on in the Magic Lantern, and that's music people made.

## What isn't in it yet

- **A relay for calls.** Voices go straight between browsers. Most home networks allow that; some phone
  networks and offices don't, and for those a relay (a TURN server) is needed. We don't run one yet.
- **Reading emergents' answers aloud in the circle.** magenta can already read a message aloud; the circle
  doesn't ask it to.
- **Content warnings on Releases.** magenta is getting a veil for videos that carry one. The Magic Lantern
  doesn't know about it yet.
- **Trophy cases** for the on-chain merch, and anything to *do* down here beyond being together.

## License

The Rabbithole Bacon License 1.0, as in magenta, Rabbithole, arthel, PickiPedia and maybelle-config: see
[LICENSE.MD](LICENSE.MD).
