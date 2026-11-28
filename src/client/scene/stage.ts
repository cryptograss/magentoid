import * as THREE from "three";

/**
 * The stage: the one canvas, the camera looking down on it, and the darkness.
 *
 * The camera never turns. It hangs to the south of whatever it's following
 * and looks north and down, the way the old overhead adventures did, so
 * "up the screen" is always north and a cavern's way back is always at the
 * bottom.
 */

/** The colour of the dark: what rock fades to with distance. */
export const DARK = 0x05040a;

/** Where the camera hangs from the thing it follows: up, and back towards the south. */
const BOOM = new THREE.Vector3(0, 33, 24);

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(34, 1, 0.5, 400);
  readonly renderer: THREE.WebGLRenderer;
  /** How far the camera is pulled back: 1 is usual; the mouse wheel changes it. */
  zoom = 1;
  /** Pulled back further still, to take in something big (the screen in the Magic Lantern). */
  wide = false;

  private focus = new THREE.Vector3();
  private wanted = new THREE.Vector3();
  /** Set while watching the screen in the Magic Lantern: a fixed place to look from, and at. */
  private seat: { from: THREE.Vector3; at: THREE.Vector3 } | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setClearColor(DARK);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.scene.fog = new THREE.FogExp2(DARK, 0.014);
    // A little cold light from nowhere, so the shapes of things can be made out beyond the lantern.
    this.scene.add(new THREE.HemisphereLight(0x4a5796, 0x0e0b18, 0.9));
    this.resize();
    addEventListener("resize", () => this.resize());
    canvas.addEventListener("wheel", (event) => {
      this.zoom = Math.max(0.55, Math.min(1.7, this.zoom * (event.deltaY > 0 ? 1.08 : 0.93)));
    }, { passive: true });
  }

  /** Follow this place. `at once` jumps there (on arriving in a cavern) instead of gliding. */
  follow(x: number, z: number, atOnce = false) {
    this.wanted.set(x, 0, z);
    if (atOnce) this.focus.copy(this.wanted);
  }

  /** Look from a fixed place at a fixed thing (the screen), or go back to following (null). */
  sitAt(view: { from: THREE.Vector3; at: THREE.Vector3 } | null) {
    this.seat = view;
  }

  render(dt: number) {
    const ease = 1 - Math.exp(-dt * 5);
    if (this.seat) {
      this.camera.position.lerp(this.seat.from, ease);
      this.focus.lerp(this.seat.at, ease);
    } else {
      this.focus.lerp(this.wanted, ease);
      // On a tall screen (a phone held upright) pull back, so the cavern isn't a keyhole.
      const tall = Math.min(1.6, Math.max(1, 0.95 / this.camera.aspect));
      const boom = BOOM.clone().multiplyScalar(this.zoom * tall * (this.wide ? 1.3 : 1));
      this.camera.position.lerp(this.focus.clone().add(boom), this.seat === null ? 1 : ease);
    }
    this.camera.lookAt(this.focus);
    this.renderer.render(this.scene, this.camera);
  }

  private resize() {
    const width = innerWidth;
    const height = innerHeight;
    // Phones have sharp screens and small engines: don't draw more dots than they can keep up with.
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, matchMedia("(pointer: coarse)").matches ? 1.5 : 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }
}
