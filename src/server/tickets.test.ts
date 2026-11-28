import { describe, expect, it } from "vitest";
import { Tickets } from "./tickets";

describe("tickets", () => {
  const tickets = new Tickets();

  it("reads back the name it was issued for", () => {
    expect(tickets.read(tickets.issue("justin"))).toBe("justin");
    expect(tickets.read(tickets.issue("Zoë Mäkinen"))).toBe("Zoë Mäkinen");
  });

  it("refuses a ticket with the name changed", () => {
    const [, expires, signature] = tickets.issue("skyler").split(".");
    const forged = `${Buffer.from("justin").toString("base64url")}.${expires}.${signature}`;
    expect(tickets.read(forged)).toBeNull();
  });

  it("refuses a ticket made later, or by another server", () => {
    const issued = tickets.issue("justin", 1000, 5_000);
    expect(tickets.read(issued, 5_500)).toBe("justin");
    expect(tickets.read(issued, 6_001)).toBeNull();
    expect(new Tickets().read(tickets.issue("justin"))).toBeNull();
    // Nor can the hour be pushed back: it's signed too.
    const [name, , signature] = issued.split(".");
    expect(tickets.read(`${name}.99999999999999.${signature}`, 6_001)).toBeNull();
  });

  it("refuses anything that isn't a ticket", () => {
    for (const junk of [undefined, null, 42, "", "a.b", "a.b.c.d", {}, "..", "justin"]) expect(tickets.read(junk)).toBeNull();
  });
});
