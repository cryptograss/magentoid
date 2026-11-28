# How it's built

This is for reading the code. It goes in the order that makes each part easiest to follow: what never changes
first, then the server, then the browser.

Every file opens with a comment that says what it's for and why it's the way it is. This page is the map
between them.

## The shape of it

```
            magenta                         PickiPedia          delivery-kid
        (Moods, sign-in)                (the list of Releases)   (their files)
               ▲   ▲                            ▲                    ▲
     asks what's│   │ your own words,           │                    │
     been said  │   │ straight from             │                    │
               │   │ your browser               │                    │
        ┌──────┴───┼────────────────────────────┴──┐                 │
        │  the game's server (src/server)          │                 │
        │  one room for each cavern in use         │                 │
        └──────▲───────────────────────────────────┘                 │
               │ who's where, what's showing                         │
        ┌──────┴────────────────┐        voices, a shared screen     │
        │ your browser           │◄──────────────────────────────►  other browsers
        │ (src/client)           │        (straight across)          │
        └────────────────────────┴───────────────────────────────────┘
                                      the film itself
```

Three things are worth holding on to:

1. **The server never carries sound or pictures.** Voices and shared screens go straight between browsers.
   Films come from wherever they're kept. The server only says who's where and what's on.
2. **The server never writes to magenta.** It reads what's public. When you say something in a Mood, by
   typing or aloud, your own browser posts it, as you.
3. **Nobody stores a cavern.** Its walls are worked out from its Mood's name, the same way on the server and
   in every browser.

## What never changes: `src/world`

Read these first. They have no network and no screen in them, only rules, and each has tests beside it
(`*.test.ts`) that say what it promises.

| File | What it decides |
|---|---|
| `rng.ts` | Random numbers that come out the same every time, from a piece of text. |
| `atlas.ts` | Which caverns there are and which tunnels join them, from magenta's list of Moods. |
| `cavern.ts` | One cavern's shape: walls, tunnel mouths, rocks, fire. Where you can stand, and how a step slides round things. |
| `people.ts` | The emergents' colours, a colour for everybody else, and what a guest may call themself. |
| `show.ts` | What a pasted link turns out to be, and how a film's place is reckoned from one shared clock. |

`cavern.ts` holds the one piece of geometry in the game. A cavern is a ring of distances: "the wall is this
far from the middle, in this direction", all the way round. Standing inside is "nearer the middle than the
wall, and not inside a rock". Walking is "go where you meant to, then settle to the nearest place you can
stand", which is what makes a traveller slide along a wall instead of stopping dead. The straight walk from
each tunnel to the fire is kept clear of rocks, and that's the whole reason every tunnel can be reached from
every other. A test walks each one to prove it.

## The server: `src/server`

| File | What it does |
|---|---|
| `config.ts` | The settings, and the three ways to run it. |
| `magenta.ts` | The only file that asks magenta anything. Boils each answer down to what the game shows. |
| `keeper.ts` | One listener for the whole server, so magenta is asked each thing once. |
| `tickets.ts` | How a room knows you're who magenta says you are. |
| `releases.ts` | PickiPedia's list of Releases, as things that can be put on. |
| `state.ts` | What Colyseus sends to everyone in a cavern: who's there and where, and what's showing. |
| `CavernRoom.ts` | One cavern. Every request a browser can make, and the check each gets. |
| `main.ts` | The front door: the rooms, and the few questions a browser asks before walking in. |
| `gateway.ts`, `standin.ts` | For working on your own machine: a stand-in for magenta, and a way to reach it. |

### How it hears a Mood without leaning on magenta

Reading a Mood's talk is a heavy thing to ask of magenta: a second or more of its time, and a hundred
kilobytes or four. So the keeper asks for it as seldom as it can:

- Every three seconds it asks one small question that magenta answers from memory, for every Mood at once:
  "what's happening right now?". The answer says when something was last said in each Mood.
- Only when that time has changed, in a cavern with somebody in it, does it ask for that Mood's new talk, and
  then only for what came after the last line it has.
- Reads of a Mood's talk go one at a time, never side by side.
- With nobody in any cavern, it asks nothing.

The same small question says which emergents are at work where, which is what the lights by the fires are.

### How it knows who you are

Only magenta knows who's signed in. When the game is served from magenta's own address, your browser sends
magenta's sign-in cookie along with its first question (`/game/hello`). The server passes that one cookie to
magenta, asks "whose browser is this?", and gives your browser a **ticket**: your name, the time it runs out
(twelve hours on), and a signature only this server can make. You show the ticket at each cavern. The server
keeps no cookie and no list of who's signed in, so signing out of magenta doesn't take a ticket back: until it
runs out, or the server restarts, the game still knows you. Your words don't go with it, though. Those are
posted with magenta's cookie, so signed out, magenta refuses them and the scribe stops.

Anyone without a ticket is a guest, and types a name. Every guest's name is given a "~" in front, which a
guest can't type and no signed-in name has: a stranger who types "justin" walks in as "~justin". Marking only
the names that are somebody's wasn't enough. "justin 2" is nobody's name, and it's what a second signed-in
Justin is called; "rе" with a Cyrillic "е" is nobody's either. So the mark is on every guest, wherever a name
is shown: over a figure, on the map, in "put on by".

### What a room trusts

Nothing. A browser *asks*; the room decides (`CavernRoom.ts`):

- **Walking.** Your browser moves you at once, so it feels quick, and tells the room where you are ten times a
  second. The room checks each step is short enough to have walked, and ends where you can stand. It doesn't
  check the line between: a step is short enough that this doesn't matter. If not, it tells
  you where you really are.
- **The circle.** The room says who's in it and whether each may speak (`mic`). It passes call set-up notes
  only between two people who are both in it. It can't do more, because the sound never passes through it. So
  the rule "a guest listens, in a Mood's cavern" is kept by every *listener's* browser: it plays nobody the
  room hasn't given a microphone, whatever their browser sends (`voice/call.ts`, `openEars`). A browser can
  tell the room its own microphone has gone off, and can't take that back without leaving the circle.
- **The screen.** A link is worked out on the server (`world/show.ts`), never trusted from the browser. Anyone
  may put on a Release or a YouTube video. Only somebody signed in may make everyone's browser fetch from an
  address of their own choosing.

## The browser: `src/client`

`main.ts` is the only file that knows all the parts. It walks your traveller, and when you pass through a
tunnel it tells every part the cavern has changed.

| Part | Files | What it does |
|---|---|---|
| The line to the server | `net.ts` | Which room you're in; leaving one and joining the next; the server's clock. |
| Drawing | `scene/` | `stage.ts` the camera, `cavernView.ts` the rock, `figures.ts` travellers and emergents' lights, `screen.ts` the Magic Lantern's screen. |
| Steering | `input.ts` | Keys, or a thumb. |
| What's over the cave | `hud/` | `feedPanel.ts` the talk, `mapPanel.ts` the map, `callBar.ts` the circle's bar, `programme.ts` choosing a film, `markdown.ts` making a message safe to show. |
| The circle | `voice/` | `mesh.ts` browser-to-browser connections, `call.ts` the microphone and who's heard, and three that write what you say into the Mood: `segmenter.ts` decides where one thing said ends, `scribe.ts` records it, `courier.ts` gets it to magenta. |
| The Magic Lantern | `theater/` | `players.ts` the two things that play, `theater.ts` keeping yours in step. |
| Your words to magenta | `magenta.ts` | Saying something in a Mood, posting a memo. |

### Drawing a cave with no pictures

The rock is one sheet of triangles, pulled up into walls wherever `world/cavern.ts` says the wall is
(`scene/cavernView.ts`). Each face is one flat colour. The camera never turns: it looks north and down, so
the walls to the south, nearest the camera, are kept low like the cut-away front of a doll's house. The rock
at the far end of each tunnel is left black, which reads as the tunnel going on.

Only a handful of real lights are lit at once (your lantern, the fire, two crystals, the water, any emergents
at work). Everything else that glows is a soft round picture added over the top, which costs almost nothing.

### How a message is made safe

Messages are markdown, and anyone can sign in to magenta and write one. `hud/markdown.ts` escapes every
character that means something to a browser first, and then builds back only what a message is allowed to
become: bold, a link, a recording's player. Its tests throw scripts at it.

### How what you say gets written down

In a Mood's cavern, signed in, joining the circle starts the scribe:

1. `call.ts` listens to your microphone many times a second and decides whether you're speaking.
2. `segmenter.ts` decides where one thing you said ends: after a pause of 1.2 seconds, or at a minute. It
   drops silence and coughs. It also keeps to magenta's pace by holding a memo open until there's room, for
   at most a minute and a half. magenta takes six voice requests in each minute of its clock from one
   signed-in browser, counting magenta's own read-alouds in the same six; the segmenter cuts at most five in
   any sixty seconds, leaving one spare.
3. `scribe.ts` records each piece, and `courier.ts` posts it to magenta as a voice memo, then as a message
   linking the memo. magenta's own Scribe writes the words out after the link. That's the same road a memo
   takes from magenta's page, so the emergents read it the same way.

So the record is "a few seconds behind": as long as it takes you to finish a sentence, and magenta to hear it.

A name said aloud is treated as magenta treats one typed. Signed in with an SSH key, "Magent, …" becomes a
mention and wakes magent. Signed in through PickiPedia, it stays a name and wakes nobody. That's magenta's
rule, and the game says so before you first join a circle.

### When magenta says no

Nothing is said off the record in a Mood's cavern, so a "no" from magenta can't mean "carry on talking".
`courier.ts` sorts each one, and its tests (`courier.test.ts`) are the list:

| magenta answers | What it means | What the courier does |
|---|---|---|
| 429 with the memo's `url` | Voice has spent its budget for the day. The recording is kept; nothing will transcribe it. | Posts the link without words, saying why, in the form magenta's page offers "hear it again" on. Never uploads it again. The microphone stays on. |
| 429 "slow down" | Six voice requests this minute already. | Waits ten seconds and asks again. |
| nothing, or a 502 from in front of it | magenta is restarting, or the network's gone. | Waits and asks again, for as long as it takes. After three minutes the microphone goes off; what's waiting is still tried. |
| 400, 413, or a 503 in magenta's own words | It can't read this recording, or voice isn't set up. | Leaves a line in the Mood: "🎙 (0:12 said in the circle wasn't written down: …)". The microphone goes off. |
| 401, 403, 404, 423 | Signed out, not allowed, the Mood gone, every Mood locked. | The microphone goes off. What was waiting is given up, and each piece is told to the speaker. |

A recording is uploaded once. If the `say` after it fails, only the `say` is tried again: each upload uses one
of the browser's six voice requests for the minute. (It doesn't cost a second transcription. magenta keeps a
recording by the hash of its bytes and hears each one once; checked by running its code at 732178a.)

"The microphone goes off" means for everyone. `call.ts` stops the recorder, lets the microphone go, and tells
the room, which marks that traveller a listener; every other browser then stops playing what theirs sends.
Leaving the circle and joining again starts afresh.

What the room can't check: that a signed-in browser really is running its scribe. It takes a signed-in
browser's word for that, as magenta takes its word for what it types.

### How everyone sees the same moment of a film

The room keeps a few facts (`world/show.ts`): what's on, whether it's playing, and "it was at second 42 when
my clock said so". Each browser asks the server's clock a few times on arriving (`net.ts`), and from then on
can work out where the film should be right now. A few times a second `theater/theater.ts` compares that
with its own player, and if they've drifted more than a second and a half apart, moves the player. Nobody's
browser is in charge. Pause, and you've changed the room's facts, and every browser follows.

A film that plays in a `<video>` is painted onto the stone screen in the cavern too. YouTube plays inside its
own frame, which a page may show but not copy, so for YouTube the stone shows a card and the picture is in the
page.

## Trying it on your own machine

```
npm run standin
GATEWAY=1 MAGENTA_URL=http://127.0.0.1:4900 npm run dev
```

The stand-in (`src/server/standin.ts`) answers the same addresses in the same shapes as magenta, keeps the
same rules about writing, and signs you in with a link: `/standin/signin/justin`. It doesn't transcribe: a
memo's "words" only say that it was heard. `tools/standin.ts` puts a little talk in it to start with. Two more
links are switches: `/standin/voice/spent` makes it answer as magenta does once voice's budget for the day is
gone, and `/standin/voice/back` gives the budget back.

The gateway (`GATEWAY=1`) makes the game's own address answer for magenta's paths too, by passing them to the
stand-in, cookies and all. That's how the real deployment looks to a browser. It refuses to point anywhere
but your own machine.

## The tests

`npm test` runs four kinds:

- **The rules** (`src/world/*.test.ts`, `src/client/**/*.test.ts`): plain functions, plain answers. Among
  them, what's done with each "no" from magenta (`voice/courier.test.ts`, with a scripted magenta), and the
  scribe with a pretend recorder under it (`voice/scribe.test.ts`).
- **Reading magenta** (`src/server/magenta.test.ts`, `keeper.test.ts`): against answers copied from the real
  magenta, and against the stand-in.
- **The rooms** (`src/server/CavernRoom.test.ts`): the real server, real clients, a stand-in magenta behind.
- **The doors** (`src/server/tickets.test.ts`, `front.test.ts`): a forged or run-out ticket is refused, and the
  stand-in, through the gateway, keeps magenta's rules for writing.

What none of them run: `call.ts`, `mesh.ts` and `theater.ts`, which need a real browser's microphone,
connections and players. The playtest below is the only thing that drives those.

And one that isn't run by `npm test`, because it needs a browser:

```
node tools/playtest.mjs http://localhost:15100
```

Two pretend people, each in a browser of their own, walk in, talk, and watch a film. It checks that sound
really arrives and is played, that each one's words land in the Mood under their own name, and that the film
is at the same second for both. It checks the record's rules between real browsers too: a guest whose browser
has been doctored to send sound reaches the others' browsers and isn't played; with voice's budget spent, each
recording is uploaded once and posted without words; and somebody signed out of magenta mid-call loses their
microphone, for everyone. To check the real layout (the game under `/magentoid/`, magenta at the same
address), run `tools/front.mjs` in front and aim the playtest at `http://localhost:5300/magentoid`.

In the browser's console, `magentoid` is the game's parts as they are now: `magentoid.link.state` is what the
room last said.
