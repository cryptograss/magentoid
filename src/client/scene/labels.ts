import * as THREE from "three";

/**
 * Words in the world: a name over a traveller's head, a Mood's name over its tunnel.
 *
 * Each is drawn once onto a small canvas and shown on a flat card that always
 * faces the camera (a "sprite").
 */

const FONT = 'Georgia, "Times New Roman", serif';

export function label(text: string, colour: number, options: { size?: number; italic?: boolean; dim?: boolean } = {}): THREE.Sprite {
  const size = options.size ?? 1;
  const canvas = document.createElement("canvas");
  const pen = canvas.getContext("2d")!;
  const font = `${options.italic ? "italic " : ""}44px ${FONT}`;
  pen.font = font;
  const width = Math.ceil(pen.measureText(text).width) + 28;
  canvas.width = width;
  canvas.height = 64;
  pen.font = font;
  pen.textBaseline = "middle";
  // A dark edge round the letters, so they read against rock and against fire alike.
  pen.lineWidth = 7;
  pen.lineJoin = "round";
  pen.strokeStyle = "rgba(6, 4, 12, 0.9)";
  pen.strokeText(text, 14, 34);
  pen.fillStyle = `#${colour.toString(16).padStart(6, "0")}`;
  pen.fillText(text, 14, 34);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, opacity: options.dim ? 0.7 : 1, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set((width / 64) * 0.9 * size, 0.9 * size, 1);
  sprite.renderOrder = 10;
  return sprite;
}

/** A soft round glow: cheap pretend light, for lanterns and crystals that can't each have a real one. */
let glowTexture: THREE.Texture | null = null;
export function glow(colour: number, size: number, strength = 1): THREE.Sprite {
  if (!glowTexture) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 128;
    const pen = canvas.getContext("2d")!;
    const fade = pen.createRadialGradient(64, 64, 0, 64, 64, 64);
    fade.addColorStop(0, "rgba(255,255,255,1)");
    fade.addColorStop(0.3, "rgba(255,255,255,0.45)");
    fade.addColorStop(1, "rgba(255,255,255,0)");
    pen.fillStyle = fade;
    pen.fillRect(0, 0, 128, 128);
    glowTexture = new THREE.CanvasTexture(canvas);
  }
  const material = new THREE.SpriteMaterial({ map: glowTexture, color: colour, transparent: true, opacity: strength, blending: THREE.AdditiveBlending, depthWrite: false, fog: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(size, size, 1);
  return sprite;
}

/** Free what a label or a glow of our own making holds. (The shared glow picture is kept.) */
export function discard(object: THREE.Object3D) {
  object.traverse((part) => {
    const mesh = part as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const material of [mesh.material].flat()) {
      if (!material) continue;
      const map = (material as THREE.SpriteMaterial).map;
      if (map && map !== glowTexture) map.dispose();
      material.dispose();
    }
  });
}
