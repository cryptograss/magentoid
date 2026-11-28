import * as THREE from "three";
import { HOLLOW } from "../../world/atlas";
import { CIRCLE_RADIUS, FIRE_RADIUS, wallAt, type Mouth, type Point, type Shape } from "../../world/cavern";
import { fromHue } from "../../world/people";
import { rngFrom } from "../../world/rng";
import { discard, glow, label } from "./labels";
import { DARK } from "./stage";

/**
 * A cavern, drawn.
 *
 * Nothing here is loaded from a file: no models, no pictures. The rock is one
 * sheet of triangles pulled up into walls wherever world/cavern.ts says the
 * wall is, and everything else is a handful of plain shapes, each face one
 * flat colour. That's the look of the old polygon adventures, and it means
 * there's nothing to license and nothing an image model made.
 *
 * Because the camera always looks north, the walls to the south (nearest the
 * camera) are kept low, like the cut-away front of a doll's house. Otherwise
 * they'd hide the floor.
 */

/** How wide each square of the rock sheet is, in metres. Smaller is smoother and slower. */
const CELL = 1.15;
/** How far the rock goes on beyond the walls before the dark takes over. */
const BEYOND = 9;

const MAGENTA = 0xff67fd;
const AMBER = 0xffb347;

const smooth = (t: number) => {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
};
const mix = (a: THREE.Color, b: THREE.Color, t: number) => a.clone().lerp(b, Math.max(0, Math.min(1, t)));

/** How high the wall stands in one direction: tall to the north, a low lip to the south. */
export function wallHeight(angle: number): number {
  const southness = smooth((Math.sin(angle) + 0.3) / 0.85);
  return 5.4 - 4.7 * southness;
}

export class CavernView {
  readonly group = new THREE.Group();
  /** This cavern's own colour: its crystals, its water. */
  readonly tint: number;

  private fireLight: THREE.PointLight | null = null;
  private flames: THREE.Mesh[] = [];
  private flare = 0;
  private sparks: { points: THREE.Points; speeds: Float32Array; age: number } | null = null;
  private shards: THREE.MeshLambertMaterial;
  private water: THREE.MeshBasicMaterial | null = null;
  private mouthGlows = new Map<string, THREE.Sprite>();

  constructor(private readonly shape: Shape) {
    this.tint = shape.id === HOLLOW ? MAGENTA : shape.kind === "theater" ? AMBER : fromHue(shape.hue, 0.75, 0.62);
    this.shards = new THREE.MeshLambertMaterial({ color: this.tint, emissive: this.tint, emissiveIntensity: 0.85, flatShading: true });

    this.group.add(this.rock());
    for (const mouth of shape.mouths) this.group.add(this.mouth(mouth));
    this.addRocks();
    this.addCrystals();
    if (shape.pool) this.addPool(shape.pool);
    if (shape.fire) this.addFire(shape.fire, shape.id === HOLLOW ? 1.5 : 1);
    if (shape.kind === "theater") this.addBenches();
  }

  /** Somebody spoke in the Mood: the fire leaps and throws sparks. */
  leap() {
    this.flare = 1;
    if (!this.shape.fire || this.sparks) return;
    const count = 26;
    const places = new Float32Array(count * 3);
    const speeds = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      places.set([this.shape.fire.x, 0.8, this.shape.fire.z], i * 3);
      speeds.set([(Math.random() - 0.5) * 2.4, 2.5 + Math.random() * 3.5, (Math.random() - 0.5) * 2.4], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(places, 3));
    const points = new THREE.Points(geometry, new THREE.PointsMaterial({ color: MAGENTA, size: 0.22, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
    this.sparks = { points, speeds, age: 0 };
    this.group.add(points);
  }

  /** Light a tunnel mouth by how lively the Mood beyond it is, in the colour of whoever spoke there last. */
  warm(to: string, warmth: number, colour: number) {
    const lit = this.mouthGlows.get(to);
    if (!lit) return;
    lit.material.color.setHex(colour);
    lit.material.opacity = 0.22 + 0.6 * warmth;
    lit.scale.setScalar(4 + 4 * warmth);
  }

  update(time: number, dt: number) {
    this.flare = Math.max(0, this.flare - dt * 0.9);
    const flicker = 0.86 + 0.09 * Math.sin(time * 11.3) + 0.05 * Math.sin(time * 23.7 + 1.3);
    if (this.fireLight) this.fireLight.intensity = (this.fireLight.userData.base as number) * (flicker + this.flare * 0.9);
    this.flames.forEach((flame, i) => {
      const lick = 1 + 0.14 * Math.sin(time * (9 + i * 3.1) + i) + this.flare * 0.5;
      flame.scale.set(1, lick, 1);
      flame.rotation.y = time * (0.7 + i * 0.4);
    });
    this.shards.emissiveIntensity = 0.7 + 0.25 * Math.sin(time * 1.3);
    if (this.water) this.water.opacity = 0.42 + 0.1 * Math.sin(time * 0.9);

    if (this.sparks) {
      const { points, speeds } = this.sparks;
      this.sparks.age += dt;
      const places = points.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < places.count; i++) {
        places.setXYZ(i, places.getX(i) + speeds[i * 3] * dt, places.getY(i) + speeds[i * 3 + 1] * dt, places.getZ(i) + speeds[i * 3 + 2] * dt);
      }
      places.needsUpdate = true;
      (points.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - this.sparks.age / 1.6);
      if (this.sparks.age > 1.6) {
        this.group.remove(points);
        discard(points);
        this.sparks = null;
      }
    }
  }

  dispose() {
    discard(this.group);
  }

  /** The floor and the walls: one sheet of triangles, flat where the cavern is and pulled up where it isn't. */
  private rock(): THREE.Mesh {
    const shape = this.shape;
    const random = rngFrom(`rock:${shape.id}`);
    const reach = Math.max(...shape.wall) + BEYOND;
    const across = Math.ceil(reach / CELL) * 2 + 1;
    const half = (across - 1) / 2;

    // Where each corner of the sheet is. They're shaken out of their rows so the rock doesn't look like graph paper.
    const corners: THREE.Vector3[] = [];
    const outside: number[] = [];
    for (let row = 0; row < across; row++) {
      for (let column = 0; column < across; column++) {
        const x = (column - half) * CELL + (random() - 0.5) * CELL * 0.62;
        const z = (row - half) * CELL + (random() - 0.5) * CELL * 0.62;
        const angle = Math.atan2(z, x);
        const beyond = Math.hypot(x, z) - wallAt(shape, angle); // more than 0: past the wall
        let height = (random() - 0.5) * 0.09;
        if (beyond > 0) height = wallHeight(angle) * smooth(beyond / 2.5) + random() * 0.75 * Math.min(1, beyond / 1.5);
        else if (shape.pool) {
          const wet = Math.hypot(x - shape.pool.x, z - shape.pool.z) / shape.pool.r;
          if (wet < 1) height -= 0.3 * (1 - wet * wet);
        }
        corners.push(new THREE.Vector3(x, height, z));
        outside.push(beyond);
      }
    }

    const floor = new THREE.Color(0x1c1a2e);
    const worn = new THREE.Color(0x2f2c49);
    const stone = mix(new THREE.Color(0x2a2843), new THREE.Color(this.tint), 0.05);
    const crown = new THREE.Color(0x0e0d18);
    const dark = new THREE.Color(DARK);
    const black = new THREE.Color(0x000000);
    // The rock at the far end of a tunnel's alcove is left black: that's the tunnel going on into the dark.
    const mouthAngles = shape.mouths.map((mouth) => mouth.angle);
    const tunnelHalfAngle = 2.1 / shape.radius;
    const inATunnel = (x: number, z: number) => {
      const angle = Math.atan2(z, x);
      return mouthAngles.some((mouth) => Math.abs(((angle - mouth + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < tunnelHalfAngle);
    };
    const walks = shape.fire ? shape.mouths.map((mouth) => [mouth.at, shape.fire!] as const) : [];

    const places: number[] = [];
    const colours: number[] = [];
    const face = (a: number, b: number, c: number) => {
      const [p, q, r] = [corners[a], corners[b], corners[c]];
      const beyond = (outside[a] + outside[b] + outside[c]) / 3;
      const height = (p.y + q.y + r.y) / 3;
      let colour: THREE.Color;
      if (beyond <= 0 && height < 0.4) {
        const middle = { x: (p.x + q.x + r.x) / 3, z: (p.z + q.z + r.z) / 3 };
        // The way from each tunnel to the fire is a shade paler: worn by feet, and easy to follow.
        const onAWalk = walks.some(([from, to]) => distanceToWalk(middle, from, to) < 1.25);
        colour = mix(floor, worn, (onAWalk ? 0.75 : 0) + random() * 0.3);
      } else if (beyond > 0.2 && inATunnel((p.x + q.x + r.x) / 3, (p.z + q.z + r.z) / 3)) {
        colour = black;
      } else {
        colour = mix(stone, crown, height / 6 + (random() - 0.5) * 0.25);
      }
      // Far beyond the walls the rock fades into the dark, so the sheet has no edge to see.
      colour = mix(colour, dark, (beyond - 4.5) / 4);
      for (const corner of [p, q, r]) {
        places.push(corner.x, corner.y, corner.z);
        colours.push(colour.r, colour.g, colour.b);
      }
    };
    for (let row = 0; row < across - 1; row++) {
      for (let column = 0; column < across - 1; column++) {
        const a = row * across + column;
        const [b, c, d] = [a + 1, a + across, a + across + 1];
        // Each square is two triangles. Which way it's cut alternates, like a chessboard.
        if ((row + column) % 2) {
          face(a, c, b);
          face(b, c, d);
        } else {
          face(a, c, d);
          face(a, d, b);
        }
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(places, 3));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  }

  /** A tunnel mouth: its name over it, a lit stone either side, and a glow on the floor. */
  private mouth(mouth: Mouth): THREE.Group {
    const group = new THREE.Group();
    const out = { x: Math.cos(mouth.angle), z: Math.sin(mouth.angle) };

    // Two small lit stones stand either side of it.
    const side = { x: -out.z, z: out.x };
    for (const sign of [-1, 1]) {
      const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), this.shards);
      marker.position.set(mouth.at.x + side.x * 2.1 * sign, 0.55, mouth.at.z + side.z * 2.1 * sign);
      marker.scale.y = 1.9;
      group.add(marker);
    }

    const lit = glow(this.tint, 5, 0.3);
    lit.position.set(mouth.at.x, 0.5, mouth.at.z);
    group.add(lit);
    this.mouthGlows.set(mouth.to, lit);

    const name = label(mouth.label, 0xf4e8ff, { size: 1.25 });
    name.position.set(mouth.at.x - out.x * 0.6, 3.1, mouth.at.z - out.z * 0.6);
    group.add(name);
    return group;
  }

  private addRocks() {
    const random = rngFrom(`rocks:${this.shape.id}`);
    const material = new THREE.MeshLambertMaterial({ color: mix(new THREE.Color(0x35304f), new THREE.Color(this.tint), 0.08), flatShading: true });
    for (const rock of this.shape.rocks) {
      // A stalagmite: a rough cone, leaning a little, with a smaller one or two beside it.
      const spire = new THREE.Mesh(new THREE.ConeGeometry(rock.r * 0.95, rock.h, 5 + Math.floor(random() * 3), 1), material);
      spire.position.set(rock.x, rock.h / 2 - 0.05, rock.z);
      spire.rotation.set((random() - 0.5) * 0.22, random() * Math.PI, (random() - 0.5) * 0.22);
      this.group.add(spire);
      if (rock.r > 0.8) {
        const beside = new THREE.Mesh(new THREE.ConeGeometry(rock.r * 0.45, rock.h * 0.5, 5, 1), material);
        const turn = random() * Math.PI * 2;
        beside.position.set(rock.x + Math.cos(turn) * rock.r * 0.55, rock.h * 0.25, rock.z + Math.sin(turn) * rock.r * 0.55);
        this.group.add(beside);
      }
    }
  }

  private addCrystals() {
    const random = rngFrom(`crystals:${this.shape.id}`);
    for (const crystal of this.shape.crystals) {
      const cluster = new THREE.Group();
      cluster.position.set(crystal.x, 0.2, crystal.z);
      for (let i = 0; i < 3; i++) {
        const shard = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), this.shards);
        const tall = crystal.h * (i === 0 ? 1 : 0.45 + random() * 0.3);
        shard.scale.set(0.8, tall / 0.6, 0.8);
        shard.position.set(i === 0 ? 0 : (random() - 0.5) * 0.9, tall / 2, i === 0 ? 0 : (random() - 0.5) * 0.9);
        shard.rotation.set((random() - 0.5) * 0.7, random() * Math.PI, (random() - 0.5) * 0.7);
        cluster.add(shard);
      }
      const halo = glow(this.tint, 3.4, 0.4);
      halo.position.y = crystal.h * 0.6;
      cluster.add(halo);
      if (crystal.lit) {
        const light = new THREE.PointLight(this.tint, 26, 20, 1.7);
        light.position.y = crystal.h + 0.6;
        cluster.add(light);
      }
      this.group.add(cluster);
    }
  }

  private addPool(pool: Point & { r: number }) {
    this.water = new THREE.MeshBasicMaterial({ color: this.tint, transparent: true, opacity: 0.45, fog: false });
    const surface = new THREE.Mesh(new THREE.CircleGeometry(pool.r * 1.02, 13), this.water);
    surface.rotation.x = -Math.PI / 2;
    surface.position.set(pool.x, -0.08, pool.z);
    this.group.add(surface);
    const light = new THREE.PointLight(this.tint, 30, 24, 1.7);
    light.position.set(pool.x, 1.4, pool.z);
    this.group.add(light);
  }

  private addFire(fire: Point, scale: number) {
    const hearth = new THREE.Group();
    hearth.position.set(fire.x, 0, fire.z);
    const stoneMaterial = new THREE.MeshLambertMaterial({ color: 0x3a3454, flatShading: true });
    for (let i = 0; i < 9; i++) {
      const turn = (i / 9) * Math.PI * 2;
      const stone = new THREE.Mesh(new THREE.DodecahedronGeometry(0.3, 0), stoneMaterial);
      stone.position.set(Math.cos(turn) * (FIRE_RADIUS + 0.22), 0.14, Math.sin(turn) * (FIRE_RADIUS + 0.22));
      stone.rotation.set(turn, turn * 2, 0);
      hearth.add(stone);
    }
    // Flat stones to sit on, a little way back from the heat.
    for (let i = 0; i < 6; i++) {
      const turn = (i / 6) * Math.PI * 2 + 0.4;
      const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.7, 0.14, 6), stoneMaterial);
      seat.position.set(Math.cos(turn) * CIRCLE_RADIUS, 0.05, Math.sin(turn) * CIRCLE_RADIUS);
      hearth.add(seat);
    }
    const colours = [0xff5a1f, 0xff9a2e, 0xffd76a];
    colours.forEach((colour, i) => {
      const flame = new THREE.Mesh(new THREE.ConeGeometry((0.62 - i * 0.17) * scale, (1.5 - i * 0.25) * scale, 5, 1), new THREE.MeshBasicMaterial({ color: colour, fog: false }));
      flame.geometry.translate(0, ((1.5 - i * 0.25) * scale) / 2, 0); // so it grows upward from the ground when it flickers
      flame.position.y = 0.15 + i * 0.05;
      hearth.add(flame);
      this.flames.push(flame);
    });
    const halo = glow(0xff8a3c, 9 * scale, 0.5);
    halo.position.y = 1;
    hearth.add(halo);
    this.fireLight = new THREE.PointLight(0xff8a3c, 0, 46 * scale, 1.5);
    this.fireLight.userData.base = 95 * scale;
    this.fireLight.position.y = 2.2;
    hearth.add(this.fireLight);
    this.group.add(hearth);
  }

  private addBenches() {
    const stone = new THREE.MeshLambertMaterial({ color: 0x3a3454, flatShading: true });
    for (const seat of this.shape.seats) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.34, 0.62), stone);
      bench.position.set(seat.x, 0.17, seat.z);
      this.group.add(bench);
    }
    // A low amber light over the benches: enough to find a seat by, not enough to spoil the picture.
    const houseLight = new THREE.PointLight(AMBER, 26, 40, 1.4);
    houseLight.position.set(0, 7, 6);
    this.group.add(houseLight);
  }
}

function distanceToWalk(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const along = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.z - from.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(point.x - (from.x + dx * along), point.z - (from.z + dz * along));
}
