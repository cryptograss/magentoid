import type { Hello } from "../../server/main";
import { clock, type MagentaApi } from "../magenta";
import type { Link } from "../net";
import { Mesh } from "./mesh";
import { Scribe, type Report } from "./scribe";

/**
 * The circle: a cavern's call.
 *
 * Joining it connects your browser to everyone else's in the circle
 * (mesh.ts). In a Mood's cavern, if you're signed in to magenta, it also
 * starts the scribe (scribe.ts), which writes what you say into the Mood.
 * Leaving the cavern leaves its circle.
 *
 * Two rules are kept here, in each browser, because nowhere else can keep
 * them (the sound never passes through the server):
 *
 * - **You hear only those the room says may speak.** Anybody's browser can
 *   send sound. Yours plays it only if the room's own record of that
 *   traveller says they have a microphone (`openEars`, below).
 * - **In a Mood's cavern, no scribe means no microphone.** If what you say
 *   can no longer be written down, your microphone goes off and the room is
 *   told, so everyone else's browser stops listening for you too.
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
  /** Part-way into the circle: the browser is still asking about the microphone. */
  private joining = false;
  /** When each memo of the last minute was cut, in any circle: magenta paces a browser, not a cavern (segmenter.ts). */
  private readonly kept: number[] = [];

  constructor(
    private readonly link: Link,
    hello: Hello,
    private readonly magenta: MagentaApi,
    private readonly show: (state: CallState) => void,
    /** Say something to the traveller that they must see wherever they are, in the circle or out of it. */
    private readonly tell: (text: string) => void = () => {},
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
    // Who may be heard is the room's to say, and it changes: somebody's microphone goes off while they're still connected.
    link.onChange(() => this.openEars());
  }

  /** A set-up note for the call has come through the room. */
  hear(from: string, data: unknown) {
    if (this.state.inCircle) void this.mesh.hear(from, data);
  }

  async join() {
    const welcome = this.link.welcome;
    // One joining at a time. A browser can take a while over "may this page use your microphone?", and a second
    // press of V in that while would start a second microphone and a second scribe: everything said, written twice.
    if (this.state.inCircle || this.joining || !welcome) return;
    let note = "";
    if (welcome.maySpeak) {
      this.joining = true;
      try {
        this.microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      } catch {
        note = "No microphone (the browser said no), so you're listening only.";
      } finally {
        this.joining = false;
      }
    }
    if (this.link.welcome !== welcome) return this.hangUp(); // walked on while the browser was asking about the microphone

    this.mesh.setLocal(this.microphone);
    if (this.microphone) {
      this.listenForSpeech(this.microphone);
      if (welcome.onRecord && welcome.cavern.mood) {
        const mood = welcome.cavern.mood;
        const scribe: Scribe = new Scribe(this.microphone, mood, this.magenta, (report) => this.told(scribe, mood, report), { kept: this.kept });
        this.scribe = scribe;
        scribe.start();
      }
    }
    this.set({ inCircle: true, listening: !this.microphone, muted: false, recordingTo: this.scribe ? welcome.cavern.mood : null, note });
    this.link.send("voice", true);
    // Allowed to speak, but with no microphone to speak into: the room is told, so it shows us as the listener we are.
    if (welcome.maySpeak && !this.microphone) this.link.send("voice.listen");
  }

  leave() {
    if (!this.state.inCircle) return;
    this.link.send("voice", false);
    this.hangUp();
  }

  /** The cavern's been left behind (and its room with it): close everything, without a word to a room that's gone. */
  hangUp() {
    // The scribe first: its recorder hands over what it holds before the microphone under it ends.
    // What's on its way to the Mood still goes (courier.ts), and is told to the traveller if it can't.
    this.scribe?.stop();
    this.scribe = null;
    this.letGoOfMicrophone();
    this.mesh.close();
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
    voice.muted = !this.mayBeHeard(peer);
    void voice.play().catch(() => this.set({ note: "Click anywhere to hear the circle: the browser wants a click before it plays sound." }));
  }

  /**
   * Play only those the room says may speak.
   *
   * A browser can send sound whether or not it may. A guest's own browser
   * never asks for the microphone in a Mood's cavern, but nothing stops a
   * doctored one from sending anyway, and what it sent would be heard by all
   * and written nowhere. So each listener's browser keeps the rule, going by
   * the room's word (`mic`) and never the sender's. It's asked again every
   * time the room's state changes, so a speaker whose microphone the room
   * takes away falls silent here at once.
   */
  private openEars() {
    for (const [peer, voice] of this.voices) voice.muted = !this.mayBeHeard(peer);
  }

  private mayBeHeard(peer: string): boolean {
    return this.link.state?.players?.get(peer)?.mic === true;
  }

  /** Stop listening to the microphone for speech, and let go of it. */
  private letGoOfMicrophone() {
    if (this.ear) {
      clearInterval(this.ear.timer);
      void this.ear.context.close();
      this.ear = null;
    }
    this.microphone?.getTracks().forEach((track) => track.stop());
    this.microphone = null;
    this.mesh.setLocal(null);
    this.speaking = false;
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

  /** News from a scribe about what was said in `mood`. It may come after that circle's been left: its last words are still on their way. */
  private told(scribe: Scribe, mood: string, report: Report) {
    // Something said and not written is told wherever the traveller is now: they may have walked on.
    if (report.state === "lost") {
      return this.tell(`${clock(report.seconds)} of what you said in #${mood} wasn't written down: ${report.why}.${report.noted ? ` #${mood} has a line saying so.` : ""}`);
    }
    if (scribe !== this.scribe) return; // the rest is about a circle we're no longer in
    if (report.state === "posted") this.set({ note: report.unheard ? `kept in #${mood} as a recording, without its words: ${report.unheard}` : `written into #${mood}` });
    if (report.state === "waiting") this.set({ note: `not written yet: ${report.why}` });
    if (report.state === "stopped") {
      // In a Mood's cavern nobody speaks off the record, so with no scribe there's no microphone either.
      // The room is told, and with that everyone else's browser stops listening for us (openEars, in theirs).
      // Leaving the circle and joining again starts both afresh.
      scribe.stop();
      this.scribe = null;
      this.letGoOfMicrophone();
      this.link.send("voice.listen");
      this.set({ listening: true, muted: false, recordingTo: null, note: `Your microphone is off, because what you say can't be written down: ${report.why}. Once that's put right, leave the circle and join it again.` });
    }
  }

  private set(change: Partial<CallState>) {
    this.state = { ...this.state, ...change };
    this.show(this.state);
  }
}
