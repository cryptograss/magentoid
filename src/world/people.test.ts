import { describe, expect, it } from "vitest";
import { EMERGENTS, colourOf, guestName } from "./people";

describe("names and colours", () => {
  it("gives each emergent its own colour, and everyone else one made from their name", () => {
    expect(colourOf("magent")).toBe(0xff67fd);
    expect(colourOf("blu")).toBe(EMERGENTS.blu);
    expect(colourOf("skyler")).toBe(colourOf("skyler"));
    expect(colourOf("skyler")).not.toBe(colourOf("fibonacci"));
  });

  it("marks every guest, so no name a guest types can pass for somebody's", () => {
    expect(guestName("Justin")).toBe("~Justin");
    expect(guestName("magent")).toBe("~magent");
    expect(guestName("wanderer")).toBe("~wanderer");
    // What a second signed-in Justin is called (CavernRoom's unusedName), typed by a stranger.
    expect(guestName("justin 2")).toBe("~justin 2");
    // "re" with a Cyrillic "е": a different name to a computer, the same one to the eye.
    expect(guestName("r\u0435")).toBe("~r\u0435");
    expect(colourOf("~magent")).toBe(colourOf("magent"));
  });

  it("cleans up whatever a guest typed, and won't let them type the mark away", () => {
    expect(guestName("  <b>Earl</b>\u0000   Scruggs  ")).toBe("~bEarlb Scruggs");
    expect(guestName("x".repeat(80))).toBe(`~${"x".repeat(20)}`);
    expect(guestName("")).toBe("~traveller");
    expect(guestName(42)).toBe("~traveller");
    expect(guestName("~~~")).toBe("~traveller");
    // Marks that look like "~", or would put the name on a line of its own, go the same way.
    for (const typed of ["～justin", "˜justin", "\u223cjustin", "\u200bjustin", "\njustin"]) expect(guestName(typed), JSON.stringify(typed)).toBe("~justin");
  });
});
