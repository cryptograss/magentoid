/**
 * Sound and pictures sent straight from browser to browser (WebRTC).
 *
 * In a call of five, each browser holds four connections, one to each of the
 * others: a "mesh". Nothing in the middle carries the sound, so there's no
 * media server to run, and it suits the handful of people a cavern holds.
 *
 * Two browsers can't connect until they've swapped a few notes about how
 * ("here's what I can send", "here's an address to try me at"). They have no
 * way to reach each other yet, so the cavern's room passes those notes along
 * (server/CavernRoom.ts, "rtc"). After that the room is out of it.
 *
 * To keep it simple, exactly one side ever makes the opening offer: whoever
 * calls `ring`. In the circle that's the newcomer; for a shared screen, the
 * one sharing.
 */

export interface MeshHooks {
  /** Send a set-up note to one peer, through the room. */
  send: (to: string, data: unknown) => void;
  /** A peer's sound or picture has arrived. */
  onStream: (peer: string, stream: MediaStream) => void;
  /** A peer has gone, or the connection to them has failed. */
  onGone: (peer: string) => void;
}

interface Peer {
  connection: RTCPeerConnection;
  /** Addresses that arrived before we knew what the peer was offering. */
  waiting: RTCIceCandidateInit[];
  /** Our own addresses, gathered for a moment and sent together. */
  outbox: RTCIceCandidateInit[];
  flush: ReturnType<typeof setTimeout> | null;
}

export class Mesh {
  private peers = new Map<string, Peer>();
  private local: MediaStream | null = null;

  constructor(
    private readonly ice: RTCIceServer[],
    private readonly hooks: MeshHooks,
  ) {}

  /** What we send to every peer: a microphone, a screen, or nothing (to only listen). Set it before ringing anyone. */
  setLocal(stream: MediaStream | null) {
    this.local = stream;
  }

  has(peer: string): boolean {
    return this.peers.has(peer);
  }

  /** Make the opening offer to a peer. */
  async ring(peer: string): Promise<void> {
    const { connection } = this.open(peer);
    // With nothing to send, still ask to receive: otherwise the offer is for no sound at all.
    if (!this.local) connection.addTransceiver("audio", { direction: "recvonly" });
    await connection.setLocalDescription(await connection.createOffer());
    this.hooks.send(peer, { sdp: connection.localDescription });
  }

  /** A set-up note from a peer has come through the room. */
  async hear(from: string, data: unknown): Promise<void> {
    const note = (data ?? {}) as { sdp?: RTCSessionDescriptionInit; ice?: RTCIceCandidateInit[] };
    try {
      if (note.sdp?.type === "offer") {
        this.drop(from); // an offer starts afresh
        const peer = this.open(from);
        await peer.connection.setRemoteDescription(note.sdp);
        await peer.connection.setLocalDescription(await peer.connection.createAnswer());
        this.hooks.send(from, { sdp: peer.connection.localDescription });
        await this.addWaiting(peer);
      } else if (note.sdp?.type === "answer") {
        const peer = this.peers.get(from);
        if (!peer) return;
        await peer.connection.setRemoteDescription(note.sdp);
        await this.addWaiting(peer);
      } else if (Array.isArray(note.ice)) {
        const peer = this.peers.get(from);
        if (!peer) return;
        if (peer.connection.remoteDescription) for (const candidate of note.ice) await peer.connection.addIceCandidate(candidate);
        else peer.waiting.push(...note.ice);
      }
    } catch (error) {
      console.warn(`call set-up with ${from} went wrong:`, error);
    }
  }

  drop(peer: string) {
    const found = this.peers.get(peer);
    if (!found) return;
    this.peers.delete(peer);
    if (found.flush) clearTimeout(found.flush);
    found.connection.close();
    this.hooks.onGone(peer);
  }

  /** Drop everyone not in `wanted`. */
  keepOnly(wanted: ReadonlySet<string>) {
    for (const peer of [...this.peers.keys()]) if (!wanted.has(peer)) this.drop(peer);
  }

  close() {
    this.keepOnly(new Set());
  }

  private open(id: string): Peer {
    const connection = new RTCPeerConnection({ iceServers: this.ice });
    const peer: Peer = { connection, waiting: [], outbox: [], flush: null };
    this.peers.set(id, peer);
    for (const track of this.local?.getTracks() ?? []) connection.addTrack(track, this.local!);

    connection.ontrack = (event) => this.hooks.onStream(id, event.streams[0] ?? new MediaStream([event.track]));
    // A browser finds a dozen addresses in a burst. Sent one by one they'd look like a flood to the room, so they go together.
    connection.onicecandidate = (event) => {
      if (!event.candidate) return;
      peer.outbox.push(event.candidate.toJSON());
      peer.flush ??= setTimeout(() => {
        peer.flush = null;
        this.hooks.send(id, { ice: peer.outbox.splice(0) });
      }, 120);
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "failed" && this.peers.get(id) === peer) this.drop(id);
    };
    return peer;
  }

  private async addWaiting(peer: Peer) {
    for (const candidate of peer.waiting.splice(0)) await peer.connection.addIceCandidate(candidate);
  }
}
