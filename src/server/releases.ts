import { tidyCid } from "../world/show";

/**
 * The Releases that can be put on in the Magic Lantern.
 *
 * A Release is a recording a person made and published: a film or a song,
 * pinned to IPFS and listed on PickiPedia. PickiPedia has the list; delivery-kid
 * serves the files. A film it has prepared is a folder of streams (master.m3u8)
 * with a poster beside it.
 */

export interface Release {
  cid: string;
  title: string;
  /** A song, not a film. */
  audio: boolean;
  poster: string;
  /** Its page on PickiPedia. */
  page: string;
}

type ReadList = () => Promise<any[]>;

const AUDIO = new Set(["audio/mpeg", "audio/mp3", "audio/ogg", "audio/flac", "audio/wav", "audio/x-wav", "audio/webm", "audio/mp4", "audio/aac"]);
const STREAMS = new Set(["application/vnd.apple.mpegurl", "application/x-mpegurl"]);
/** PickiPedia's list is kept this long before it's asked for again. */
const KEEP_FOR = 10 * 60_000;

export class Releases {
  private kept: Release[] = [];
  private readAt = 0;
  private reading: Promise<Release[]> | null = null;

  constructor(
    private readonly pickipedia: string,
    private readonly gateway: string,
    private readonly readList: ReadList = () => fromPickiPedia(pickipedia),
  ) {}

  /** Every Release that plays, newest first. If PickiPedia can't be reached, the last list it gave stands. */
  async all(now = Date.now()): Promise<Release[]> {
    if (now - this.readAt < KEEP_FOR && this.kept.length) return this.kept;
    this.reading ??= this.readList()
      .then((listed) => {
        this.kept = listed.map((raw) => this.toRelease(raw)).filter((release): release is Release => release !== null).reverse();
        this.readAt = Date.now();
        return this.kept;
      })
      .catch((error) => {
        console.warn("couldn't read PickiPedia's Releases:", (error as Error).message);
        return this.kept;
      })
      .finally(() => {
        this.reading = null;
      });
    return this.reading;
  }

  async find(cid: string): Promise<Release | null> {
    return (await this.all()).find((release) => release.cid === tidyCid(cid)) ?? null;
  }

  private toRelease(raw: any): Release | null {
    if (typeof raw?.ipfs_cid !== "string" || !raw.ipfs_cid) return null;
    const type = typeof raw.file_type === "string" ? raw.file_type.toLowerCase() : "";
    const film = type.startsWith("video") || STREAMS.has(type);
    if (!film && !AUDIO.has(type)) return null; // a picture, or a type nobody said: nothing to play
    const cid = tidyCid(raw.ipfs_cid);
    const pageTitle = typeof raw.page_title === "string" && raw.page_title ? raw.page_title : raw.ipfs_cid;
    return {
      cid,
      title: typeof raw.title === "string" && raw.title ? raw.title : cid,
      audio: !film,
      poster: film ? `${this.gateway}/ipfs/${cid}/poster.jpg` : "",
      page: `${this.pickipedia}/wiki/Release:${encodeURIComponent(pageTitle)}`,
    };
  }
}

async function fromPickiPedia(pickipedia: string): Promise<any[]> {
  const answer = await fetch(`${pickipedia}/api.php?action=releaselist&format=json`, {
    headers: { "User-Agent": "magentoid (the caverns under magenta)" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!answer.ok) throw new Error(`PickiPedia said ${answer.status}`);
  const body = (await answer.json()) as { releases?: unknown };
  return Array.isArray(body.releases) ? body.releases : [];
}
