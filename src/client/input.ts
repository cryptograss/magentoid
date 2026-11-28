import { byId, typing } from "./hud/dom";

/**
 * Which way the traveller is being steered: by the arrow keys or WASD, or by
 * a thumb dragged on the screen.
 *
 * It answers one question, every frame: "which way, and how hard?" as a
 * direction with a length from 0 (standing) to 1 (walking). East is +x, south is +z.
 */
export class Input {
  private held = new Set<string>();
  private thumb: { id: number; fromX: number; fromY: number; x: number; z: number } | null = null;
  private stick = byId("stick");

  constructor(canvas: HTMLCanvasElement, onKey: (key: string) => void) {
    addEventListener("keydown", (event) => {
      if (typing() || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(key)) event.preventDefault();
      if (!event.repeat) onKey(key);
      this.held.add(key);
    });
    addEventListener("keyup", (event) => this.held.delete(event.key.length === 1 ? event.key.toLowerCase() : event.key));
    // Keys held when the window loses the keyboard would stay "held" for ever.
    addEventListener("blur", () => this.held.clear());

    // A thumb put down anywhere on the cave is a joystick, centred where it landed.
    canvas.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" || this.thumb) return;
      this.thumb = { id: event.pointerId, fromX: event.clientX, fromY: event.clientY, x: 0, z: 0 };
      this.stick.hidden = false;
      this.stick.style.left = `${event.clientX}px`;
      this.stick.style.top = `${event.clientY}px`;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener("pointermove", (event) => {
      if (!this.thumb || event.pointerId !== this.thumb.id) return;
      const dx = (event.clientX - this.thumb.fromX) / 50;
      const dy = (event.clientY - this.thumb.fromY) / 50;
      const far = Math.max(1, Math.hypot(dx, dy));
      this.thumb.x = dx / far;
      this.thumb.z = dy / far;
      (this.stick.firstElementChild as HTMLElement).style.transform = `translate(${this.thumb.x * 33}px, ${this.thumb.z * 33}px)`;
    });
    const lift = (event: PointerEvent) => {
      if (!this.thumb || event.pointerId !== this.thumb.id) return;
      this.thumb = null;
      this.stick.hidden = true;
      (this.stick.firstElementChild as HTMLElement).style.transform = "";
    };
    canvas.addEventListener("pointerup", lift);
    canvas.addEventListener("pointercancel", lift);
  }

  /** Which way, and how hard. */
  heading(): { x: number; z: number } {
    if (this.thumb) return Math.hypot(this.thumb.x, this.thumb.z) < 0.18 ? { x: 0, z: 0 } : { x: this.thumb.x, z: this.thumb.z };
    const has = (...keys: string[]) => keys.some((key) => this.held.has(key));
    const x = (has("ArrowRight", "d") ? 1 : 0) - (has("ArrowLeft", "a") ? 1 : 0);
    const z = (has("ArrowDown", "s") ? 1 : 0) - (has("ArrowUp", "w") ? 1 : 0);
    const far = Math.hypot(x, z);
    return far ? { x: x / far, z: z / far } : { x: 0, z: 0 };
  }
}
