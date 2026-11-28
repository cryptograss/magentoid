import type { Welcome } from "../../server/CavernRoom";
import type { Hello } from "../../server/main";
import type { Release } from "../../server/releases";
import { hasDrifted, positionAt, type Show } from "../../world/show";
import { button, byId, el, toast } from "../hud/dom";
import { chooseShow } from "../hud/programme";
import { clock } from "../magenta";
import type { Link } from "../net";
import type { ScreenView } from "../scene/screen";
import { Mesh } from "../voice/mesh";
import { makePlayer, type Player } from "./players";

/**
 * The Magic Lantern: keeping this browser's picture in step with everyone else's.
 *
 * The room holds the facts of the show (world/show.ts): what's on, whether
 * it's playing, and where it was at a known moment. A few times a second
 * this looks at those facts and at its own player, and if they've come
 * apart (somebody paused, or sought, or this player fell behind) it puts
 * the player right. Nobody's browser is in charge: each follows the room.
 */

const keyOf = (show: Pick<Show, "kind" | "src"> | undefined | null) => (show?.kind ? `${show.kind}|${show.src}` : "");

export class Theater {
  /** Watching: the picture large in the page, and the camera sat in front of the screen. */
  watching = false;
  /** Called when watching starts or stops, so the camera can sit down or get up. */
  onWatching: (watching: boolean) => void = () => {};

  private bar = byId("theaterbar");
  private holder = byId("lantern");
  private view: ScreenView | null = null;
  private welcome: Welcome | null = null;
  private player: Player | null = null;
  /** The show the current player was made for. */
  private made = "";
  private making = false;
  private asked = false;
  private wantsClick = false;
  private loudness = 0.8;
  private drawn = "";
  private seekBar: HTMLInputElement | null = null;
  private timeText: HTMLElement | null = null;

  // A shared screen goes browser to browser, like a voice (voice/mesh.ts): from whoever shares, to each who's watching.
  private screens: Mesh;
  private myScreen: MediaStream | null = null;
  private theirScreen: MediaStream | null = null;

  constructor(
    private readonly link: Link,
    private readonly hello: Hello,
    private readonly readReleases: () => Promise<Release[]>,
  ) {
    this.screens = new Mesh(hello.ice, {
      send: (to, data) => this.link.send("rtc", { to, purpose: "screen", data }),
      // A browser shows what the room says is on, not whatever it's sent: the picture is taken from whoever's sharing, and nobody else.
      onStream: (peer, stream) => {
        const show = this.link.state?.show;
        if (show?.kind !== "screen" || peer !== show.src) return;
        this.theirScreen = stream;
        if (this.made.startsWith("screen|") && this.player) (this.player.element as HTMLVideoElement).srcObject = stream;
      },
      onGone: () => {},
    });
  }

  /** Walked into a cavern. Only the Magic Lantern has a screen. */
  enter(welcome: Welcome, view: ScreenView | null) {
    this.leave();
    this.welcome = welcome;
    this.view = view;
    this.bar.hidden = view === null;
  }

  leave() {
    this.setWatching(false);
    this.player?.destroy();
    this.player = null;
    this.made = "";
    this.drawn = "";
    this.stopSharing();
    this.view = null;
    this.bar.hidden = true;
    this.holder.hidden = true;
    this.holder.replaceChildren();
  }

  /** A set-up note for a shared screen has come through the room. */
  hear(from: string, data: unknown) {
    const show = this.link.state?.show;
    if (show?.kind !== "screen") return;
    const mine = show.src === this.welcome?.you;
    const note = (data ?? {}) as { want?: boolean; sdp?: { type?: string } };
    if (note.want) {
      // Somebody watching asks for the picture. If it's ours, ring them with it.
      if (mine && this.myScreen) void this.screens.ring(from);
      return;
    }
    // The picture goes one way, and so does the opening offer: from whoever's sharing. They take no offer
    // themselves (only answers to their own), and nobody watching takes anything from anyone else.
    if (mine ? note.sdp?.type === "offer" : from !== show.src) return;
    void this.screens.hear(from, data);
  }

  /** Put the player right. Called a few times a second. */
  tick() {
    const show = this.link.state?.show;
    if (!show || !this.view) return;
    if (keyOf(show) !== this.made) return void this.change();
    this.drawBar(show);
    const player = this.player;
    if (!player || this.making) return;

    if (!player.live()) {
      const long = player.duration();
      const wanted = positionAt(show, this.link.now());
      const shouldBe = long ? Math.min(wanted, Math.max(0, long - 0.3)) : wanted;
      if (hasDrifted(player.time(), shouldBe, show.playing)) player.seek(shouldBe);
      if (this.seekBar && long && document.activeElement !== this.seekBar) {
        this.seekBar.max = String(long);
        this.seekBar.value = String(shouldBe);
      }
      if (this.timeText) this.timeText.textContent = long ? `${clock(shouldBe)} / ${clock(long)}` : clock(shouldBe);
    } else if (this.timeText) {
      this.timeText.textContent = "live";
    }

    if (show.playing && !this.asked) {
      this.asked = true;
      void player.play().then((started) => {
        // A browser won't start sound in a page nobody has clicked. Then it's asked for a click.
        if (!started && this.player === player) {
          this.wantsClick = true;
          this.place();
        }
      });
    } else if (!show.playing && this.asked) {
      this.asked = false;
      player.pause();
    }
    // A file from a host that won't share its picture can be shown in the page but not painted on the stone.
    if (!player.video && this.holder.classList.contains("painted")) {
      this.view.showCard([show.title], `put on by ${show.by} · sit down to watch`, true);
      this.place();
    }
  }

  setWatching(watching: boolean) {
    if (this.watching === watching) return;
    this.watching = watching;
    this.place();
    this.drawn = "";
    this.onWatching(watching);
  }

  async openProgramme() {
    if (!this.view || !this.welcome) return;
    const choice = await chooseShow(this.readReleases, this.welcome.mayPutLinks);
    if (choice) this.link.send("show.put", choice);
  }

  private async share() {
    let screen: MediaStream;
    try {
      screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 20 }, audio: true });
    } catch {
      return; // they closed the browser's own chooser
    }
    this.stopSharing();
    this.myScreen = screen;
    // The browser has its own "stop sharing" button. Pressed, the show comes down for everyone.
    screen.getVideoTracks()[0]?.addEventListener("ended", () => {
      if (this.made === `screen|${this.welcome?.you}`) this.link.send("show.stop");
    });
    this.screens.setLocal(screen);
    this.link.send("show.share");
  }

  private stopSharing() {
    this.myScreen?.getTracks().forEach((track) => track.stop());
    this.myScreen = null;
    this.theirScreen = null;
    this.screens.setLocal(null);
    this.screens.close();
  }

  /** The show has changed: take the old player down and put up one for the new show. */
  private async change() {
    if (this.making) return;
    this.making = true;
    try {
      for (;;) {
        const now = this.link.state?.show;
        const view = this.view;
        if (!now || !view || keyOf(now) === this.made) break;
        const show: Show = { kind: now.kind, src: now.src, title: now.title, poster: now.poster, page: now.page, audio: now.audio, by: now.by, playing: now.playing, position: now.position, at: now.at };
        const key = keyOf(show);

        this.player?.destroy();
        this.player = null;
        this.asked = false;
        this.wantsClick = false;
        this.holder.replaceChildren();
        const mine = show.kind === "screen" && show.src === this.welcome?.you;
        if (!mine) this.stopSharing();

        if (!show.kind) {
          view.showCard(["The screen is dark."], "Put something on: press P");
        } else {
          view.showCard([show.title], `put on by ${show.by}`, true);
          // Somebody else's screen: ask them for it. It arrives a moment later (see `screens`, above).
          if (show.kind === "screen" && !mine) this.link.send("rtc", { to: show.src, purpose: "screen", data: { want: true } });
          // While it loads, the player sits in the corner of the page. (place(), below, moves it where it belongs.)
          this.holder.hidden = false;
          this.holder.className = "corner";
          const player = await makePlayer(show, {
            ipfs: this.hello.ipfs,
            mount: (element) => this.holder.append(element),
            ended: () => this.link.send("show.ended", show.src),
            stream: (mine ? this.myScreen : this.theirScreen) ?? undefined,
          }).catch((error: Error) => {
            // It wouldn't load here. Say so, and carry on following the room: the next show may load fine.
            toast(`"${show.title}" wouldn't load here: ${error.message}.`);
            view.showCard([show.title], "It wouldn't load in this browser.", true);
            return null;
          });
          if (this.view !== view) return player?.destroy(); // walked out while it was being made
          if (player) {
            player.volume(mine ? 0 : this.loudness); // your own screen's sound would only echo
            this.player = player;
            if (player.video) view.showVideo(player.video);
            else view.showCard([show.title], `put on by ${show.by} · sit down to watch`, true);
          }
        }
        this.made = key;
        this.place();
      }
    } finally {
      this.making = false;
    }
  }

  /** Where the picture is in the page: large, in the corner, or out of sight (when the stone screen shows it). */
  private place() {
    this.holder.querySelector(".start")?.remove();
    this.holder.hidden = !this.player;
    if (!this.player) return;
    if (this.wantsClick) {
      const player = this.player;
      this.holder.append(
        button("▶ Start the picture", () => {
          this.wantsClick = false;
          void player.play();
          this.place();
        }, { class: "start primary" }),
      );
    }
    const where = this.watching ? "watching" : this.player.video && !this.wantsClick ? "painted" : "corner";
    this.holder.className = where;
  }

  private drawBar(show: Show) {
    const welcome = this.welcome!;
    const signature = [keyOf(show), show.playing, show.title, show.by, this.watching, this.player?.live() ?? false].join("|");
    if (signature === this.drawn) return;
    this.drawn = signature;
    this.seekBar = this.timeText = null;

    const put = button("🎞 Put something on", () => void this.openProgramme(), { title: "P" });
    const shareScreen = welcome.mayPutLinks && "getDisplayMedia" in (navigator.mediaDevices ?? {}) ? button("🖥 Share my screen", () => void this.share()) : false;
    if (!show.kind) {
      this.bar.replaceChildren(el("span", { class: "by", text: "The screen is dark." }), put, shareScreen || "");
      return;
    }
    const live = this.player?.live() ?? show.kind === "screen";
    const parts: (HTMLElement | false | "")[] = [];
    if (!live) {
      parts.push(button(show.playing ? "⏸" : "▶", () => this.link.send(show.playing ? "show.pause" : "show.play"), { title: show.playing ? "Pause, for everyone" : "Play, for everyone" }));
      this.seekBar = el("input", { class: "seek", title: "Move the picture, for everyone" });
      this.seekBar.type = "range";
      this.seekBar.min = "0";
      this.seekBar.step = "1";
      this.seekBar.addEventListener("change", () => this.link.send("show.seek", Number(this.seekBar!.value)));
      parts.push(this.seekBar);
    }
    this.timeText = el("span", { class: "by" });
    const title = el("a", { class: "title", text: this.player?.title() || show.title });
    if (show.page) {
      title.href = show.page;
      title.target = "_blank";
      title.rel = "noopener";
    }
    const loud = el("input", { title: "How loud, for you alone" });
    loud.type = "range";
    loud.min = "0";
    loud.max = "1";
    loud.step = "0.05";
    loud.value = String(this.loudness);
    loud.style.width = "5em";
    loud.addEventListener("input", () => {
      this.loudness = Number(loud.value);
      if (!(show.kind === "screen" && show.src === welcome.you)) this.player?.volume(this.loudness);
    });
    parts.push(
      this.timeText,
      title,
      el("span", { class: "by", text: `put on by ${show.by}` }),
      el("span", { title: "How loud, for you alone", text: "🔊" }),
      loud,
      button(this.watching ? "Stop watching" : "👁 Watch", () => this.setWatching(!this.watching), { class: this.watching ? "on" : "", title: "E, at a bench" }),
      put,
      shareScreen,
      button("⏹ Take it down", () => this.link.send("show.stop"), { title: "For everyone" }),
    );
    this.bar.replaceChildren(...parts.filter((part): part is HTMLElement => part !== false && part !== ""));
  }
}
