import type { Hello } from "../../server/main";
import type { MagentaApi } from "../magenta";
import type { Link } from "../net";
import { Mesh } from "./mesh";
import { Scribe, type ScribeReport } from "./scribe";

/**
 * The circle: a cavern's call.
 *
 * Joining it connects your browser to everyone else's in the circle
 * (mesh.ts). In a Mood's cavern, if you're signed in to magenta, it also
 * starts the scribe (scribe.ts), which writes what you say into the Mood.
 * Leaving the cavern leaves its circle.
 */

export interface CallState {
  inCircle: boolean;
  /** In the circle with no microphone: hearing, not heard. */
  listening: boolean;
  muted: boolean;
  /** What you say is being written into this Mood. null: nothing is. */
  recordingTo: string | null;
  /** The newest thing worth telling: "posted 0:07", "magenta said slow down". */
  note: string;
}

/** How often the microphone is listened to for speech, in milliseconds. */
const SLICE = 50;
/** Louder than this, and it's speech. (The level is a root-mean-square of the wave, 0 to 1.) */
const SPEECH = 0.018;
/** Speech isn't called over until it's been quiet this long (ms): words have gaps. */
const HANG = 280;

export class Call {
  state: CallState = { inCircle: false, listening: false, muted: false, recordingTo: null, note: "" };

  private mesh: Mesh;
  private microphone: MediaStream | null = null;
  private scribe: Scribe | null = null;
  private voices = new Map<string, HTMLAudioElement>();
  private ear: { context: AudioContext; timer: ReturnType<typeof setInterval> } | null = null;
  private speaking = false;

  constructor(
    private readonly link: Link,
    hello: Hello,
    private readonly magenta: MagentaApi,
    private readonly show: (state: CallState) => void,
  ) {
    this.mesh = new Mesh(hello.ice, {
      send: (to, data) => this.link.send("rtc", { to, purpose: "voice", data }),
      onStream: (peer, stream) => this.play(peer, stream),
      onGone: (peer) => {
        this.voices.get(peer)?.remove();
        this.voices.delete(peer);
      },
    });
    link.on("voice.ring", (others: string[]) => {
      for (const other of others) void this.mesh.ring(other);
    });
  }

  /** A set-up note for the call has come through the room. */
  hear(from: string, data: unknown) {
    if (this.state.inCircle) void this.mesh.hear(from, data);
  }

  async join() {
    const welcome = this.link.welcome;
    if (this.state.inCircle || !welcome) return;
    let note = "";
    if (welcome.maySpeak) {
      try {
        this.microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch {
        note = "No microphone (the browser said no), so you're listening only.";
      }
    }
    if (this.link.welcome !== welcome) return this.hangUp(); // walked on while the browser was asking about the microphone

    this.mesh.setLocal(this.microphone);
    if (this.microphone) {
      this.listenForSpeech(this.microphone);
      if (welcome.onRecord && welcome.cavern.mood) {
        this.scribe = new Scribe(this.microphone, welcome.cavern.mood, this.magenta, (report) => this.told(report));
        this.scribe.start();
      }
    }
    this.set({ inCircle: true, listening: !this.microphone, muted: false, recordingTo: this.scribe ? welcome.cavern.mood : null, note });
    this.link.send("voice", true);
  }

  leave() {
    if (!this.state.inCircle) return;
    this.link.send("voice", false);
    this.hangUp();
  }

  /** The cavern's been left behind (and its room with it): close everything, without a word to a room that's gone. */
  hangUp() {
    this.scribe?.stop();
    this.scribe = null;
    if (this.ear) {
      clearInterval(this.ear.timer);
      void this.ear.context.close();
      this.ear = null;
    }
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
    this.mesh.setLocal(null);
    this.mesh.close();
    this.speaking = false;
    this.set({ inCircle: false, listening: false, muted: false, recordingTo: null, note: "" });
  }

  toggleMute() {
    if (!this.microphone) return;
    const muted = !this.state.muted;
    // A muted microphone sends silence: to the others, and to the scribe, which drops silence.
    this.microphone.getAudioTracks().forEach((track) => (track.enabled = !muted));
    this.set({ muted });
  }

  /** Who the room says is in the circle now (other than us). Anyone we're connected to who isn't is dropped. */
  keepOnly(inCircle: ReadonlySet<string>) {
    this.mesh.keepOnly(inCircle);
  }

  /** Someone nearer is louder. Gently: the whole cavern is one conversation. */
  setDistance(peer: string, metres: number) {
    const voice = this.voices.get(peer);
    if (voice) voice.volume = Math.max(0.3, Math.min(1, 1.15 - metres / 40));
  }

  private play(peer: string, stream: MediaStream) {
    let voice = this.voices.get(peer);
    if (!voice) {
      voice = document.createElement("audio");
      voice.autoplay = true;
      document.body.append(voice);
      this.voices.set(peer, voice);
    }
    voice.srcObject = stream;
    void voice.play().catch(() => this.set({ note: "Click anywhere to hear the circle: the browser wants a click before it plays sound." }));
  }

  /** Watch the microphone for speech: to light the ring round your traveller, and to tell the scribe. */
  private listenForSpeech(microphone: MediaStream) {
    const context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(microphone).connect(analyser);
    const wave = new Float32Array(analyser.fftSize);
    let lastSpoke = 0;
    let lastLook = performance.now();
    const timer = setInterval(() => {
      analyser.getFloatTimeDomainData(wave);
      let energy = 0;
      for (const sample of wave) energy += sample * sample;
      const loud = Math.sqrt(energy / wave.length) > SPEECH;
      const now = performance.now();
      // A busy browser (a phone drawing the cave as fast as it can) runs this late and seldom. So each look
      // counts for however long it has really been since the last one, not for the 50 ms it was meant to be.
      const since = Math.min(1000, now - lastLook);
      lastLook = now;
      if (loud) lastSpoke = now;
      const speaking = loud || (lastSpoke > 0 && now - lastSpoke < HANG);
      if (speaking !== this.speaking) {
        this.speaking = speaking;
        this.link.send("speaking", speaking);
      }
      this.scribe?.hear(speaking, since);
    }, SLICE);
    this.ear = { context, timer };
  }

  private told(report: ScribeReport) {
    if (report.state === "posted") this.set({ note: `written into #${this.state.recordingTo ?? ""}` });
    if (report.state === "waiting") this.set({ note: `not written yet: ${report.why}` });
    if (report.state === "stopped") {
      // In a Mood's cavern nobody speaks off the record, so with no scribe there's no microphone either.
      // Leaving the circle and joining again starts both afresh.
      this.scribe = null;
      this.microphone?.getTracks().forEach((track) => track.stop());
      this.microphone = null;
      this.set({ listening: true, recordingTo: null, note: `Your microphone is off, because nothing can be written down: ${report.why}.` });
    }
  }

  private set(change: Partial<CallState>) {
    this.state = { ...this.state, ...change };
    this.show(this.state);
  }
}
