import type { Show } from "../../world/show";

/**
 * The things that actually play a show, behind one small set of controls.
 *
 * There are two. A <video> element plays a Release, a stream, a file or
 * somebody's shared screen. YouTube's own player plays YouTube. The Magic
 * Lantern (theater.ts) doesn't care which it has: it asks "where are you?",
 * says "go to second 42", and both answer the same way.
 */
export interface Player {
  /** What goes on the page: the <video>, or the box YouTube fills. */
  readonly element: HTMLElement;
  /** The <video>, if the picture can also be painted onto the screen in the cavern. */
  readonly video: HTMLVideoElement | null;
  /** Happening now, with no beginning to go back to: a shared screen, a live stream. */
  live(): boolean;
  /** Seconds in, and seconds long (0 if not known yet). */
  time(): number;
  duration(): number;
  seek(to: number): void;
  /** Resolves false if the browser won't play until somebody clicks. */
  play(): Promise<boolean>;
  pause(): void;
  volume(level: number): void;
  /** A name for what's playing, if the player knows a better one than we do. */
  title(): string;
  destroy(): void;
}

export interface Venue {
  /** Where Releases are served from. */
  ipfs: string;
  /** Put the player's element on the page. YouTube's player won't start until its frame is on one. */
  mount: (element: HTMLElement) => void;
  /** Called when the show runs out. */
  ended: () => void;
  /** For a shared screen: the picture, once it arrives from whoever is sharing. */
  stream?: MediaStream;
}

export async function makePlayer(show: Show, venue: Venue): Promise<Player> {
  return show.kind === "youtube" ? youtube(show, venue) : video(show, venue);
}

async function video(show: Show, venue: Venue): Promise<Player> {
  const element = document.createElement("video");
  element.playsInline = true;
  element.preload = "auto";
  if (show.audio && show.poster) element.poster = show.poster;
  let paintable = true;
  let hls: { destroy(): void } | null = null;
  const stream = show.kind === "release" ? `${venue.ipfs}/ipfs/${show.src}/master.m3u8` : show.kind === "hls" ? show.src : "";
  const file = show.kind === "release" ? `${venue.ipfs}/ipfs/${show.src}` : show.kind === "file" ? show.src : "";

  const playFile = () => {
    element.crossOrigin = "anonymous";
    element.src = file;
    // A host that doesn't allow sharing refuses the request above. Asked plainly it will play,
    // but then the picture can't be copied onto the screen in the cavern: only shown in the page.
    element.addEventListener(
      "error",
      () => {
        if (!paintable) return;
        paintable = false;
        element.removeAttribute("crossorigin");
        element.src = file;
      },
      { once: true },
    );
  };

  if (show.kind === "screen") {
    if (venue.stream) element.srcObject = venue.stream;
  } else if (stream && !show.audio) {
    element.crossOrigin = "anonymous";
    const { default: Hls } = await import("hls.js");
    if (Hls.isSupported()) {
      const player = new Hls({ enableWorker: true });
      hls = player;
      // An older Release is one file, with no stream prepared: when the stream can't be had, play the file.
      player.on(Hls.Events.ERROR, (_, problem) => {
        if (!problem.fatal) return;
        player.destroy();
        hls = null;
        if (file) playFile();
      });
      player.loadSource(stream);
      player.attachMedia(element);
    } else if (element.canPlayType("application/vnd.apple.mpegurl")) {
      element.src = stream; // Safari plays these streams itself
      if (file) element.addEventListener("error", playFile, { once: true });
    } else if (file) {
      playFile();
    }
  } else if (file) {
    playFile();
  }
  element.addEventListener("ended", venue.ended);
  venue.mount(element);

  return {
    element,
    get video() {
      return paintable && !show.audio ? element : null;
    },
    live: () => show.kind === "screen" || element.duration === Infinity,
    time: () => element.currentTime,
    duration: () => (Number.isFinite(element.duration) ? element.duration : 0),
    seek: (to) => {
      if (element.readyState > 0) element.currentTime = to;
    },
    play: () =>
      element.play().then(
        () => true,
        (error: Error) => error.name !== "NotAllowedError",
      ),
    pause: () => element.pause(),
    volume: (level) => {
      element.volume = level;
    },
    title: () => "",
    destroy: () => {
      hls?.destroy();
      element.removeEventListener("ended", venue.ended);
      element.pause();
      element.removeAttribute("src");
      element.srcObject = null;
      element.load();
      element.remove();
    },
  };
}

/** YouTube's player, as much of it as is used here. (It comes from a script YouTube serves, so it has no types of ours.) */
interface Tube {
  getCurrentTime(): number;
  getDuration(): number;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  setVolume(percent: number): void;
  getPlayerState(): number;
  getVideoData(): { title?: string };
  destroy(): void;
}

/** How long YouTube gets to answer before the Magic Lantern gives up on it and says so. */
const TUBE_PATIENCE = 15_000;

/** A promise that fails with `why` if it hasn't settled in time: a player that never loads mustn't hold the screen for ever. */
function inTime<T>(work: Promise<T>, why: string): Promise<T> {
  return Promise.race([work, new Promise<T>((_, fail) => setTimeout(() => fail(new Error(why)), TUBE_PATIENCE))]);
}

let tubeReady: Promise<void> | null = null;
/** Fetch YouTube's player script, once. It's only fetched when somebody puts a YouTube video on. */
function loadTube(): Promise<void> {
  tubeReady ??= new Promise((resolve) => {
    (window as any).onYouTubeIframeAPIReady = () => resolve();
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    document.head.append(script);
  });
  return inTime(tubeReady, "YouTube's player couldn't be fetched (is something blocking it?)");
}

async function youtube(show: Show, venue: Venue): Promise<Player> {
  await loadTube();
  const element = document.createElement("div");
  element.className = "tube";
  const box = document.createElement("div");
  element.append(box);
  // On the page first: YouTube's frame loads nothing, and so never says it's ready, until it's part of a page.
  venue.mount(element);
  const PLAYING = 1;
  const ENDED = 0;
  const ready = new Promise<Tube>((resolve) => {
    const made: Tube = new (window as any).YT.Player(box, {
      videoId: show.src,
      host: "https://www.youtube-nocookie.com",
      width: "100%",
      height: "100%",
      // No controls of YouTube's own: the room's are the controls, so one person scrubbing doesn't leave the rest behind.
      playerVars: { controls: 0, disablekb: 1, rel: 0, playsinline: 1, modestbranding: 1, start: Math.floor(show.position) },
      events: {
        onReady: () => resolve(made),
        onStateChange: (event: { data: number }) => {
          if (event.data === ENDED) venue.ended();
        },
      },
    });
  });
  const tube = await inTime(ready, "YouTube didn't start the video").catch((error) => {
    element.remove();
    throw error;
  });
  return {
    element,
    video: null,
    live: () => false,
    time: () => tube.getCurrentTime() || 0,
    duration: () => tube.getDuration() || 0,
    seek: (to) => tube.seekTo(to, true),
    play: async () => {
      tube.playVideo();
      // YouTube doesn't say when the browser stops it from starting. Look again in a moment.
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return tube.getPlayerState() === PLAYING || tube.getPlayerState() === 3; // 3: loading the next piece
    },
    pause: () => tube.pauseVideo(),
    volume: (level) => tube.setVolume(level * 100),
    title: () => tube.getVideoData()?.title ?? "",
    destroy: () => {
      tube.destroy();
      element.remove();
    },
  };
}
