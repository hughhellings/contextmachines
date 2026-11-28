/** An example gym's class-booking rules, checked against shapes the snippet produces from real insert bodies. */
import { RuleSet, testRule, type Rule } from "@contextmachines/rules-core";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { describeFields } from "@contextmachines/snippet/capture";

const [example] = JSON.parse(readFileSync(new URL("./fixtures/gym-class-rules.json", import.meta.url), "utf8")) as [{ rules: Rule[]; allowValues: string[] }];
const set = new RuleSet(example.rules);
const allow = new Set(example.allowValues);
const flagged = (body: unknown) => set.evaluate({ action: { id: "booking.create" }, fields: describeFields(body, allow) }, "live").filter((o) => o.status === "violated").map((o) => o.ruleId);

// A regular bringing one friend to a spin class.
const good = { member_id: "M-2207", member_since: "2025-03-14", class_type: "spin", guests: 1, waiver_signed: true, health_note: "Knee strapped, sits out the sprints" };

describe("gym class booking rules", () => {
  it("all rules are valid", () => {
    expect(set.rejected).toEqual([]);
    expect(set.size).toBe(2);
  });

  it("a complete booking passes, sent on its own or as a one-item list", () => {
    expect(flagged(good)).toEqual([]);
    expect(flagged([good])).toEqual([]);
  });

  it("blocks a newcomer with no signed waiver, and nudges a crowded heated room", () => {
    const { member_since: _, ...newcomer } = good;
    expect(flagged(newcomer)).toEqual([]); // new, but the waiver is signed
    expect(flagged({ ...newcomer, waiver_signed: false })).toEqual(["waiver-before-first-class"]);
    const { waiver_signed: __, ...unsigned } = newcomer;
    expect(flagged(unsigned)).toEqual(["waiver-before-first-class"]); // never asked is not signed
    expect(flagged({ ...newcomer, waiver_signed: "yes" })).toEqual(["waiver-before-first-class"]); // only true counts, never text
    expect(flagged({ ...good, waiver_signed: false })).toEqual([]); // a member of long standing signed one years ago
    expect(flagged({ ...good, guests: 2 })).toEqual(["heated-room-guest-limit"]);
    expect(flagged({ ...good, class_type: "pilates", guests: 3 })).toEqual([]); // the limit is for heated rooms only
    expect(flagged({ ...good, class_type: "hot-yoga", guests: "4" })).toEqual([]); // a number, never text, is compared
    expect(flagged({ ...unsigned, class_type: "hot-yoga", guests: 2 })).toEqual(["waiver-before-first-class", "heated-room-guest-limit"]);
  });

  it("a list of bookings is judged by its first one", () => {
    expect(flagged([{ ...good, guests: 3 }, good])).toEqual(["heated-room-guest-limit"]);
    expect(flagged([good, { ...good, guests: 3 }, { ...good, guests: 3 }])).toEqual([]);
  });

  it("only the class, the guest count and the waiver flag are ever sent, never who booked or their health note", () => {
    const fields = describeFields(good, allow);
    expect(fields.class_type?.value).toBe("spin");
    expect(fields.guests?.value).toBe(1);
    expect(fields.waiver_signed?.value).toBe(true);
    expect(fields.member_id?.value).toBeUndefined();
    expect(fields.member_since?.value).toBeUndefined();
    expect(fields.health_note?.value).toBeUndefined();
    expect(fields.health_note).toMatchObject({ type: "string" });
  });

  it("each rule passes its own approval tests", () => {
    for (const rule of example.rules) {
      const withTests = { ...rule, tests: { shouldFlag: [{ action: { id: "booking.create" }, fields: {} }], shouldNotFlag: [{ action: { id: "booking.create" }, fields: describeFields(good, allow) }] } };
      expect(testRule(withTests).failures).toEqual(rule.id === "heated-room-guest-limit" ? [{ case: "shouldFlag", index: 0 }] : []);
    }
  });
});
