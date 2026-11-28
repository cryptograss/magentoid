import * as THREE from "three";
import type { Shape } from "../../world/cavern";
import { discard } from "./labels";

/**
 * The screen in the Magic Lantern: a slab of stone, leaning back so it can
 * be seen from above, with the picture on it.
 *
 * A film playing in the page (a <video>) can be painted straight onto the
 * slab, so everyone standing about sees it in the cavern itself. A YouTube
 * video can't be: YouTube plays inside its own frame, which a page may show
 * but not copy. For that, and for a song, the slab shows a card saying what's
 * on, and the picture itself is in the page (hud/theaterBar.ts).
 */
export class ScreenView {
  readonly group = new THREE.Group();
  private picture: THREE.Mesh;
  private surface: THREE.MeshBasicMaterial;
  private light: THREE.PointLight;
  private lit = false;

  constructor(private readonly screen: NonNullable<Shape["screen"]>) {
    const { width, height } = screen;
    const stone = new THREE.MeshLambertMaterial({ color: 0x2a2540, flatShading: true });
    const slab = new THREE.Mesh(new THREE.BoxGeometry(width + 1.4, height + 1.4, 0.6), stone);
    slab.position.z = -0.36;
    this.surface = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, fog: false });
    this.picture = new THREE.Mesh(new THREE.PlaneGeometry(width, height), this.surface);

    const leaning = new THREE.Group();
    leaning.add(slab, this.picture);
    leaning.position.set(screen.x, height / 2 + 1.5, screen.z);
    leaning.rotation.x = -0.32;
    this.group.add(leaning);

    // The glow a screen throws on the people in front of it.
    this.light = new THREE.PointLight(0xa9b8ff, 0, 46, 1.4);
    this.light.position.set(screen.x, 5, screen.z + 7);
    this.group.add(this.light);
    this.showCard(["The screen is dark."], "Put something on: press P");
  }

  /** Paint a playing film onto the slab. */
  showVideo(video: HTMLVideoElement) {
    this.swap(new THREE.VideoTexture(video));
    this.lit = true;
  }

  /** Paint words onto the slab: what's on, or that nothing is. */
  showCard(lines: string[], small = "", lit = false) {
    const canvas = document.createElement("canvas");
    canvas.width = 1024;
    canvas.height = 576;
    const pen = canvas.getContext("2d")!;
    pen.fillStyle = lit ? "#1a1430" : "#0b0914";
    pen.fillRect(0, 0, 1024, 576);
    pen.textAlign = "center";
    pen.fillStyle = "#f4e8ff";
    lines.slice(0, 3).forEach((line, i) => {
      pen.font = `${i === 0 ? 58 : 40}px Georgia, serif`;
      pen.fillText(fit(pen, line, 940), 512, 250 + i * 70 - (lines.length - 1) * 30);
    });
    pen.font = "italic 30px Georgia, serif";
    pen.fillStyle = "#ff67fd";
    pen.fillText(fit(pen, small, 940), 512, 500);
    this.swap(new THREE.CanvasTexture(canvas));
    this.lit = lit;
  }

  update(time: number) {
    // A playing picture flickers on the faces watching it.
    this.light.intensity = this.lit ? 60 + 14 * Math.sin(time * 5.1) + 8 * Math.sin(time * 12.7) : 0;
  }

  /** Where the camera sits to watch: behind the benches, looking square at the picture. */
  view(): { from: THREE.Vector3; at: THREE.Vector3 } {
    const middle = this.screen.height / 2 + 1.5;
    return { from: new THREE.Vector3(this.screen.x, middle + 5.5, this.screen.z + 31), at: new THREE.Vector3(this.screen.x, middle - 0.5, this.screen.z) };
  }

  dispose() {
    this.surface.map?.dispose();
    discard(this.group);
  }

  private swap(texture: THREE.Texture) {
    texture.colorSpace = THREE.SRGBColorSpace;
    this.surface.map?.dispose();
    this.surface.map = texture;
    this.surface.needsUpdate = true;
  }
}

/** A line of text, cut to fit and ended with "…" if it had to be. */
function fit(pen: CanvasRenderingContext2D, text: string, width: number): string {
  if (pen.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && pen.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut}…`;
}
