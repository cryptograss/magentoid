import { describe, expect, it } from "vitest";
import { HOLLOW, LANTERN, buildAtlas } from "./atlas";
import { mood } from "./testing";

describe("the atlas", () => {
  const atlas = buildAtlas([mood("ops"), mood("general", { messages: 6000 }), mood("ops.backups"), mood("blogish", { archived: true })]);

  it("gives every open Mood a cavern, and leaves archived ones out", () => {
    expect(Object.keys(atlas.caverns).sort()).toEqual([HOLLOW, LANTERN, "general", "ops", "ops.backups"].sort());
    expect(atlas.caverns.ops.mood).toBe("ops");
    expect(atlas.caverns[HOLLOW].mood).toBeNull();
  });

  it("opens the Hollow onto the Magic Lantern and every Mood that isn't a thread, in a steady order", () => {
    expect(atlas.caverns[HOLLOW].exits.map((exit) => exit.to)).toEqual([LANTERN, "general", "ops"]);
    expect(atlas.caverns[HOLLOW].exits[1].label).toBe("#general");
  });

  it("hangs a thread off its Mood, with the way back first", () => {
    expect(atlas.caverns.ops.exits.map((exit) => exit.to)).toEqual([HOLLOW, "ops.backups"]);
    expect(atlas.caverns["ops.backups"].exits).toEqual([{ to: "ops", label: "#ops" }]);
  });

  it("opens a thread onto the Hollow when its Mood is archived", () => {
    const orphaned = buildAtlas([mood("rabbithole", { archived: true }), mood("rabbithole.editor")]);
    expect(orphaned.caverns["rabbithole.editor"].exits[0].to).toBe(HOLLOW);
    expect(orphaned.caverns[HOLLOW].exits.map((exit) => exit.to)).toContain("rabbithole.editor");
  });

  it("joins caverns both ways: every tunnel has one coming back", () => {
    for (const cavern of Object.values(atlas.caverns)) {
      for (const exit of cavern.exits) {
        expect(atlas.caverns[exit.to].exits.map((back) => back.to), `${exit.to} back to ${cavern.id}`).toContain(cavern.id);
      }
    }
  });

  it("makes a Mood with more said in it bigger, and a cavern with many tunnels big enough for them", () => {
    expect(atlas.caverns.general.radius).toBeGreaterThan(atlas.caverns.ops.radius);
    const busy = buildAtlas(Array.from({ length: 40 }, (_, i) => mood(`mood-${i}`)));
    expect(2 * Math.PI * busy.caverns[HOLLOW].radius).toBeGreaterThan(41 * 8);
  });
});
