import { describe, expect, it } from "vitest";
import { madeUpValue, type FieldFacts } from "../src/tester/values.ts";
import { DRAWN } from "../src/tester/judge.ts";
import { CREATES, recoveryFor } from "../src/tester/recover.ts";

/** The general word lists behind made-up values, drawn checks and new-record options, on everyday forms. */
const field = (over: Partial<FieldFacts>): FieldFacts => ({ tag: "input", type: "text", hint: "", label: "", placeholder: "", autocomplete: "", inputMode: "", required: true, value: "", pattern: "", min: "", max: "", step: "", minLength: -1, maxLength: -1, ...over });
const value = (over: Partial<FieldFacts>) => {
  const made = madeUpValue(field(over), new Date("2026-11-16"));
  return "value" in made ? made.value : `CANNOT ${made.varName}`;
};

describe("words for a number typed into a text box", () => {
  it.each(["qty quantity", "tickets quantity", "amount", "price per night", "units", "size", "lots", "contracts"])("%s takes a number", (hint) => {
    expect(value({ hint })).toBe("1");
  });
  it("leaves a name alone even when it mentions a size", () => {
    expect(value({ hint: "size name" })).not.toBe("1");
  });
});

describe("what a picture shows and an outline can't", () => {
  it.each(["the bar chart", "a line graph of visits", "the seating map", "a photo of the room", "the candlestick view"])("%s is drawn", (goal) => {
    expect(DRAWN.test(goal)).toBe(true);
  });
  it("isn't a plain list", () => expect(DRAWN.test("the list of guests")).toBe(false));
});

describe("an option that makes something new", () => {
  it.each(["New notebook", "New board", "New portfolio", "+ Add guest", "Create a list", "Open a new workspace"])("%s makes something", (label) => {
    expect(CREATES.test(label)).toBe(true);
  });
  it.each(["New York (EST)", "New Zealand", "Open"])("%s doesn't", (label) => {
    expect(CREATES.test(label)).toBe(false);
  });
});

describe("a refusal about the state of a record", () => {
  const plan = (refusal: string) => recoveryFor({ alerts: [refusal], choices: new Map(), submitted: true, tried: [], goal: "add a booking" });
  it.each([
    "Couldn't add it: this member is not linked to your account.",
    "Couldn't add it: this room is not part of this account.",
    "Couldn't add it: this room is no longer available.",
  ])("%s asks for other data", (refusal) => {
    expect(plan(refusal)?.kind).toBe("seed");
  });
  it("a refusal that explains no rule is left alone", () => {
    expect(plan("Couldn't add it.")).toBeUndefined();
  });
});
