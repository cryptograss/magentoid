import { describe, expect, it } from "vitest";
import { EMERGENTS, colourOf, guestName } from "./people";

describe("names and colours", () => {
  const taken = new Set(["justin", "magent", "skyler"]);

  it("gives each emergent its own colour, and everyone else one made from their name", () => {
    expect(colourOf("magent")).toBe(0xff67fd);
    expect(colourOf("blu")).toBe(EMERGENTS.blu);
    expect(colourOf("skyler")).toBe(colourOf("skyler"));
    expect(colourOf("skyler")).not.toBe(colourOf("fibonacci"));
  });

  it("marks a guest who types a name that's somebody's", () => {
    expect(guestName("Justin", taken)).toBe("~Justin");
    expect(guestName("magent", taken)).toBe("~magent");
    expect(guestName("wanderer", taken)).toBe("wanderer");
    expect(colourOf("~magent")).toBe(colourOf("magent"));
  });

  it("cleans up whatever a guest typed", () => {
    expect(guestName("  <b>Earl</b>\u0000   Scruggs  ", taken)).toBe("bEarlb Scruggs");
    expect(guestName("x".repeat(80), taken)).toHaveLength(20);
    expect(guestName("", taken)).toBe("traveller");
    expect(guestName(42, taken)).toBe("traveller");
    expect(guestName("~~~", taken)).toBe("traveller");
  });
});
