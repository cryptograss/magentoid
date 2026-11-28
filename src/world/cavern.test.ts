import { describe, expect, it } from "vitest";
import { HOLLOW, LANTERN, buildAtlas } from "./atlas";
import { mood } from "./testing";
import { MOUTH_REACH, WALK_SPEED, arrival, canStand, mouthAt, settle, shapeOf, walk, wallAt } from "./cavern";
import { rngFrom } from "./rng";

const atlas = buildAtlas([
  mood("general", { messages: 6000 }),
  mood("ops"),
  mood("interfaces", { messages: 3000 }),
  ...["clips", "tools", "search", "usage", "threads", "other-web", "notifications"].map((thread) => mood(`interfaces.${thread}`)),
  ...Array.from({ length: 14 }, (_, i) => mood(`mood-${i}`)),
]);
const shapes = Object.values(atlas.caverns).map(shapeOf);

describe("a cavern's shape", () => {
  it("comes out the same every time, and different for each cavern", () => {
    expect(shapeOf(atlas.caverns.ops)).toEqual(shapeOf(atlas.caverns.ops));
    expect(shapeOf(atlas.caverns.ops).wall).not.toEqual(shapeOf(atlas.caverns.general).wall);
  });

  it("has a mouth for every tunnel, and the way back is to the south", () => {
    const ops = shapeOf(atlas.caverns.ops);
    expect(ops.mouths.map((mouth) => mouth.to)).toEqual(atlas.caverns.ops.exits.map((exit) => exit.to));
    expect(ops.mouths[0].at.z).toBeGreaterThan(ops.radius * 0.7);
    expect(Math.abs(ops.mouths[0].at.x)).toBeLessThan(0.001);
  });

  it("lets somebody stand in every mouth and where each tunnel comes in", () => {
    for (const shape of shapes) {
      for (const mouth of shape.mouths) {
        expect(canStand(shape, mouth.at), `${shape.id}: in the mouth to ${mouth.to}`).toBe(true);
        expect(canStand(shape, mouth.inside), `${shape.id}: inside from ${mouth.to}`).toBe(true);
        expect(mouthAt(shape, mouth.at)?.to).toBe(mouth.to);
        // Arriving mustn't send you straight back down the tunnel you came out of.
        expect(mouthAt(shape, mouth.inside), `${shape.id}: arriving from ${mouth.to}`).toBeNull();
      }
    }
  });

  it("keeps the walk from every tunnel to the middle clear, so every tunnel can be reached from every other", () => {
    for (const shape of shapes) {
      const middle = shape.fire ?? { x: 0, z: 0 };
      for (const mouth of shape.mouths) {
        let at = mouth.at;
        for (let step = 0; step < 400 && Math.hypot(at.x - middle.x, at.z - middle.z) > 2.2; step++) {
          const away = Math.hypot(middle.x - at.x, middle.z - at.z);
          at = walk(shape, at, ((middle.x - at.x) / away) * 0.3, ((middle.z - at.z) / away) * 0.3);
        }
        expect(Math.hypot(at.x - middle.x, at.z - middle.z), `${shape.id}: from the mouth to ${mouth.to}`).toBeLessThan(2.3);
      }
    }
  });

  it("never lets a walk end inside a rock or beyond the wall, whichever way it wanders", () => {
    for (const shape of shapes) {
      const random = rngFrom(`wander:${shape.id}`);
      let at = arrival(shape, null);
      for (let step = 0; step < 3000; step++) {
        const heading = random() * Math.PI * 2;
        const stride = random() * WALK_SPEED * 0.25;
        at = walk(shape, at, Math.cos(heading) * stride, Math.sin(heading) * stride);
        if (!canStand(shape, at)) throw new Error(`${shape.id}: walked to (${at.x}, ${at.z}), where nobody can stand`);
      }
    }
  });

  it("settles a wild place to somewhere real", () => {
    const ops = shapeOf(atlas.caverns.ops);
    expect(canStand(ops, settle(ops, { x: 9999, z: -9999 }))).toBe(true);
    expect(canStand(ops, settle(ops, { x: NaN, z: 0 }))).toBe(true);
    expect(canStand(ops, { x: NaN, z: 0 })).toBe(false);
    expect(canStand(ops, { x: 0, z: 0 })).toBe(false); // the fire
  });

  it("brings a traveller in by the tunnel that leads back where they came from", () => {
    const interfaces = shapeOf(atlas.caverns.interfaces);
    const from = interfaces.mouths.find((mouth) => mouth.to === "interfaces.clips")!;
    expect(arrival(interfaces, "interfaces.clips")).toEqual(settle(interfaces, from.inside));
    expect(arrival(interfaces, "somewhere-else")).toEqual(settle(interfaces, interfaces.mouths[0].inside));
  });

  it("cuts each mouth's alcove back into the wall", () => {
    const hollow = shapeOf(atlas.caverns[HOLLOW]);
    const mouth = hollow.mouths[3];
    const between = (mouth.angle + hollow.mouths[4].angle) / 2;
    expect(wallAt(hollow, mouth.angle)).toBeGreaterThan(wallAt(hollow, between) + 1.5);
    expect(MOUTH_REACH).toBeLessThan(2.5);
  });

  it("gives the Magic Lantern a screen, benches facing it, and no fire", () => {
    const lantern = shapeOf(atlas.caverns[LANTERN]);
    expect(lantern.fire).toBeNull();
    expect(lantern.screen!.z).toBeLessThan(Math.min(...lantern.seats.map((seat) => seat.z)));
    expect(lantern.seats.length).toBe(21);
    expect(lantern.seats.every((seat) => canStand(lantern, seat))).toBe(true);
    expect(canStand(lantern, { x: 0, z: lantern.screen!.z })).toBe(false);
    expect(shapeOf(atlas.caverns.ops).screen).toBeNull();
  });
});
