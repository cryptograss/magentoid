import type { Cavern, CavernKind } from "./atlas";
import { between, rngFrom } from "./rng";

/**
 * The shape of one cavern: where its walls are, where its tunnels open, what
 * stands in the way, and where a traveller can and can't walk.
 *
 * Everything here is worked out from the cavern's name alone (see rng.ts), so
 * the server and every browser build exactly the same cave without sending
 * each other a single rock. The server uses it to check where people say
 * they've walked. The browser uses it for the same check, and to draw.
 *
 * Directions, looking down from above: +x is east, +z is south, towards the
 * camera. Angles run from east round through south (so south is a quarter turn).
 */

export interface Point {
  x: number;
  z: number;
}

/** A tunnel mouth, at the end of a short alcove in the wall. */
export interface Mouth {
  to: string;
  label: string;
  /** Which way from the middle of the cavern it lies. */
  angle: number;
  /** Stand within MOUTH_REACH of this and you've walked into the tunnel. */
  at: Point;
  /** Where somebody coming through this tunnel from the other side appears. */
  inside: Point;
}

/** Something round that can't be walked through. */
export interface Block extends Point {
  r: number;
}

export interface Rock extends Block {
  /** How tall it is: only for drawing. */
  h: number;
}

export interface Crystal extends Point {
  h: number;
  /** A few crystals in each cavern cast real light. The rest only glow. */
  lit: boolean;
}

export interface Shape {
  id: string;
  kind: CavernKind;
  radius: number;
  /** How far the wall is from the middle, at evenly spaced angles all the way round. */
  wall: number[];
  mouths: Mouth[];
  rocks: Rock[];
  crystals: Crystal[];
  /** Shallow water. It glows, and it can be waded through. */
  pool: Block | null;
  /** The fire that the circle sits around. The Magic Lantern is kept dark, so it has none. */
  fire: Point | null;
  /** The Magic Lantern only: where the picture hangs, and the benches facing it. */
  screen: { x: number; z: number; width: number; height: number } | null;
  seats: Point[];
  /** Everything round that blocks the way: the rocks, the fire, the posts that hold the screen up. */
  blocks: Block[];
  /** From 0 to 1: this cavern's own colour, for its crystals and its water. */
  hue: number;
}

/** How fast a traveller walks, in metres a second. */
export const WALK_SPEED = 6.5;
/** How close a traveller's middle can come to a rock. */
export const BODY = 0.5;
/** How close a traveller's middle can come to the wall. */
const WALL_MARGIN = 0.7;
/** How near a tunnel mouth counts as walking into it. */
export const MOUTH_REACH = 1.7;
/** How far a mouth's alcove is cut back into the wall, and half of how wide it is. */
const ALCOVE_DEPTH = 3.4;
const ALCOVE_HALF_WIDTH = 2.8;
/** The fire, and the ring of stones around it. */
export const FIRE_RADIUS = 0.9;
export const CIRCLE_RADIUS = 2.9;

const TURN = Math.PI * 2;

export function shapeOf(cavern: Cavern): Shape {
  const { id, kind, radius } = cavern;
  const random = rngFrom(`cavern:${id}`);

  // The way back is always to the south, nearest the camera, where it's easy to find again.
  // The Hollow has no way back, so its first tunnel (to the Magic Lantern) takes the north wall.
  const first = kind === "hollow" ? -Math.PI / 2 : Math.PI / 2;
  const mouthAngles = cavern.exits.map((_, i) => normal(first + (i * TURN) / cavern.exits.length));
  const alcoveHalfAngle = ALCOVE_HALF_WIDTH / radius;

  // A few slow waves push the wall in and out, so no two caverns are the same shape and none is a circle.
  const waves = [2, 3, 5, 7].map((count) => ({
    count,
    size: between(random, 0.02, count > 3 ? 0.045 : 0.08),
    shift: random() * TURN,
  }));
  const plainWallAt = (angle: number) =>
    radius * (0.88 + waves.reduce((sum, wave) => sum + wave.size * Math.sin(wave.count * angle + wave.shift), 0));

  const steps = Math.max(96, Math.round(radius * 5));
  const wall: number[] = [];
  for (let i = 0; i < steps; i++) {
    const angle = (i * TURN) / steps;
    let reach = plainWallAt(angle);
    for (const mouthAngle of mouthAngles) {
      const off = Math.abs(turnBetween(angle, mouthAngle)) / alcoveHalfAngle;
      if (off < 1) reach += ALCOVE_DEPTH * Math.cos((off * Math.PI) / 2) ** 2;
    }
    wall.push(reach);
  }

  const mouths: Mouth[] = cavern.exits.map((exit, i) => {
    const angle = mouthAngles[i];
    const plain = plainWallAt(angle);
    return {
      ...exit,
      angle,
      at: polar(angle, plain + ALCOVE_DEPTH - 1.3),
      inside: polar(angle, plain - 2.6),
    };
  });

  const theater = kind === "theater";
  const fire: Point | null = theater ? null : { x: 0, z: 0 };
  const screen = theater ? { x: 0, z: -radius * 0.6, width: 17.6, height: 9.9 } : null;
  const seats: Point[] = [];
  if (theater) {
    for (let row = 0; row < 3; row++) {
      for (let seat = -3; seat <= 3; seat++) seats.push({ x: seat * 2, z: 0.5 + row * 2.4 });
    }
  }

  const pool: Block | null =
    kind === "hollow" || (!theater && random() < 0.65)
      ? { ...polar(random() * TURN, radius * between(random, 0.42, 0.58)), r: between(random, 2.4, kind === "hollow" ? 5.5 : 3.8) }
      : null;

  // Rocks go anywhere that isn't the fire, the water, or the straight walk from a tunnel to the fire.
  // Keeping those walks clear is what guarantees every tunnel can be reached from every other.
  const rocks: Rock[] = [];
  const wanted = theater ? 0 : Math.round(radius * 1.1);
  for (let tries = 0; rocks.length < wanted && tries < wanted * 14; tries++) {
    const angle = random() * TURN;
    const rock: Rock = {
      ...polar(angle, between(random, 0.2, 0.92) * (plainWallAt(angle) - 1.6)),
      r: between(random, 0.45, 1.25),
      h: between(random, 1.3, 4.4),
    };
    const onAWalk = mouths.some((mouth) => distanceToWalk(rock, mouth.at, fire!) < rock.r + 2);
    const byTheFire = Math.hypot(rock.x - fire!.x, rock.z - fire!.z) < CIRCLE_RADIUS + rock.r + 1.6;
    const inTheWater = pool !== null && Math.hypot(rock.x - pool.x, rock.z - pool.z) < pool.r + rock.r;
    const crowded = rocks.some((other) => Math.hypot(rock.x - other.x, rock.z - other.z) < rock.r + other.r + 1.3);
    if (!onAWalk && !byTheFire && !inTheWater && !crowded) rocks.push(rock);
  }

  // Crystals grow out of the foot of the wall, between the tunnels, where nobody walks.
  const crystals: Crystal[] = [];
  const crystalsWanted = Math.round(radius * 0.8);
  for (let tries = 0; crystals.length < crystalsWanted && tries < crystalsWanted * 10; tries++) {
    const angle = random() * TURN;
    if (mouthAngles.some((mouthAngle) => Math.abs(turnBetween(angle, mouthAngle)) < alcoveHalfAngle * 1.4)) continue;
    crystals.push({
      ...polar(angle, plainWallAt(angle) + between(random, -0.2, 0.7)),
      h: between(random, 0.9, 2.6),
      lit: crystals.length < 2,
    });
  }

  const blocks: Block[] = [...rocks];
  if (fire) blocks.push({ ...fire, r: FIRE_RADIUS });
  if (screen) {
    for (let x = -screen.width / 2; x <= screen.width / 2 + 0.01; x += 1.1) blocks.push({ x: screen.x + x, z: screen.z, r: 0.6 });
  }

  return { id, kind, radius, wall, mouths, rocks, crystals, pool, fire, screen, seats, blocks, hue: random() };
}

/** How far the wall is from the middle in one direction. */
export function wallAt(shape: Shape, angle: number): number {
  const steps = shape.wall.length;
  const place = (normal(angle) / TURN) * steps;
  const before = Math.floor(place) % steps;
  const after = (before + 1) % steps;
  const part = place - Math.floor(place);
  return shape.wall[before] * (1 - part) + shape.wall[after] * part;
}

/** Can a traveller stand here: inside the walls, and not inside a rock? */
export function canStand(shape: Shape, point: Point): boolean {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return false;
  // A hair of slack, so a place that `settle` chose always counts as standable.
  const slack = 0.01;
  if (Math.hypot(point.x, point.z) > wallAt(shape, Math.atan2(point.z, point.x)) - WALL_MARGIN + slack) return false;
  return shape.blocks.every((block) => Math.hypot(point.x - block.x, point.z - block.z) >= block.r + BODY - slack);
}

/**
 * The nearest place to `point` where a traveller can stand.
 *
 * Walking is "go where you meant to, then settle": a step into a rock ends
 * up beside the rock, and a step into the wall ends up along it. That's what
 * makes a traveller slide round things instead of stopping dead.
 */
export function settle(shape: Shape, point: Point): Point {
  let { x, z } = point;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return arrival(shape, null);
  for (let pass = 0; pass < 3; pass++) {
    for (const block of shape.blocks) {
      const dx = x - block.x;
      const dz = z - block.z;
      const apart = Math.hypot(dx, dz);
      const needed = block.r + BODY;
      if (apart >= needed) continue;
      if (apart < 1e-6) {
        x = block.x + needed;
      } else {
        x = block.x + (dx / apart) * needed;
        z = block.z + (dz / apart) * needed;
      }
    }
    const out = Math.hypot(x, z);
    const limit = wallAt(shape, Math.atan2(z, x)) - WALL_MARGIN;
    if (out > limit) {
      x *= limit / out;
      z *= limit / out;
    }
  }
  return { x, z };
}

/** Where a traveller at `from` ends up after trying to move by (dx, dz). */
export function walk(shape: Shape, from: Point, dx: number, dz: number): Point {
  return settle(shape, { x: from.x + dx, z: from.z + dz });
}

/** The tunnel mouth a traveller is standing in, if any. */
export function mouthAt(shape: Shape, point: Point): Mouth | null {
  return shape.mouths.find((mouth) => Math.hypot(point.x - mouth.at.x, point.z - mouth.at.z) <= MOUTH_REACH) ?? null;
}

/**
 * Where somebody arriving from the cavern `from` appears: just inside the
 * tunnel that leads back there. Arriving any other way (the map, a link),
 * they come in by the first tunnel, the way back.
 */
export function arrival(shape: Shape, from: string | null): Point {
  const mouth = shape.mouths.find((m) => m.to === from) ?? shape.mouths[0];
  // The Hollow has no way back to come in by. Somebody who simply appears there appears by its fire.
  if (shape.kind === "hollow" && mouth?.to !== from && shape.fire) return settle(shape, { x: shape.fire.x, z: shape.fire.z + CIRCLE_RADIUS + 1.2 });
  return mouth ? settle(shape, mouth.inside) : { x: 0, z: shape.radius * 0.5 };
}

function polar(angle: number, distance: number): Point {
  return { x: Math.cos(angle) * distance, z: Math.sin(angle) * distance };
}

/** An angle brought into the range 0 to a full turn. */
function normal(angle: number): number {
  return ((angle % TURN) + TURN) % TURN;
}

/** The shortest turn from one angle to another: between minus half a turn and plus half a turn. */
function turnBetween(from: number, to: number): number {
  return normal(to - from + Math.PI) - Math.PI;
}

/** How far a point is from the straight walk between two places. */
function distanceToWalk(point: Point, from: Point, to: Point): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const along = Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.z - from.z) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(point.x - (from.x + dx * along), point.z - (from.z + dz * along));
}
