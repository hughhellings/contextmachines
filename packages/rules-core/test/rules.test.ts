import { describe, expect, it } from "vitest";
import { RuleSet, testRule, type DeterministicRule, type EvalContext, type ModelRule } from "../src/index.ts";

const confirming = (fields: EvalContext["fields"]): EvalContext => ({ action: { id: "booking.confirm" }, fields });

const depositRequired: DeterministicRule = {
  id: "deposit_required",
  version: 1,
  kind: "deterministic",
  bindsTo: { actions: ["booking.confirm"] },
  when: { op: "or", args: [{ op: "not", arg: { op: "exists", arg: { var: "fields.deposit" } } }, { op: "eq", left: { var: "fields.deposit.empty" }, right: { lit: true } }] },
  action: "nudge",
  message: "This booking has no deposit. Add one before confirming?",
  status: "approved",
  tests: {
    shouldFlag: [confirming({}), confirming({ deposit: { type: "string", empty: true } })],
    shouldNotFlag: [confirming({ deposit: { type: "string", empty: false, length: 400 } })],
  },
};

describe("RuleSet", () => {
  it("flags a violation with evidence and only for bound actions", () => {
    const set = new RuleSet([depositRequired]);
    const [outcome] = set.evaluate(confirming({ deposit: { type: "string", empty: true } }), "live");
    expect(outcome).toMatchObject({ ruleId: "deposit_required", status: "violated", effectiveAction: "nudge" });
    expect(outcome?.evidence).toContainEqual({ op: "eq", path: "fields.deposit.empty", actual: true, expected: true, result: true });
    expect(set.evaluate({ action: { id: "booking.create" } }, "live")).toEqual([]);
  });

  it("downgrades every action to observe in shadow mode", () => {
    const set = new RuleSet([{ ...depositRequired, action: "block" }]);
    const [outcome] = set.evaluate(confirming({}), "shadow");
    expect(outcome).toMatchObject({ status: "violated", configuredAction: "block", effectiveAction: "observe" });
  });

  it("ignores drafts and disabled rules", () => {
    const set = new RuleSet([{ ...depositRequired, status: "draft" }, { ...depositRequired, id: "other", status: "disabled" }]);
    expect(set.size).toBe(0);
  });

  it("rejects invalid rules individually without affecting valid ones", () => {
    const broken = { ...depositRequired, id: "broken", when: { op: "exec", args: [] } } as unknown as DeterministicRule;
    const set = new RuleSet([broken, depositRequired, { ...depositRequired }]);
    expect(set.rejected.map((r) => r.ruleId)).toEqual(["broken", "deposit_required"]); // second is a duplicate id
    expect(set.size).toBe(1);
  });

  it("routes model rules to the server via needs_model, with a cheap pre-filter", () => {
    const clarity: ModelRule = {
      id: "cancellation_policy_clear",
      version: 2,
      kind: "model",
      instruction: "Do the notes clearly say whether the booking can be cancelled?",
      when: { op: "eq", left: { var: "fields.notes.empty" }, right: { lit: false } },
      bindsTo: { actions: ["booking.confirm"] },
      action: "nudge",
      message: "Make the cancellation policy explicit.",
      status: "approved",
    };
    const set = new RuleSet([clarity]);
    expect(set.evaluate(confirming({ notes: { type: "string", empty: false, length: 900 } }), "live")[0]?.status).toBe("needs_model");
    expect(set.evaluate(confirming({ notes: { type: "string", empty: true } }), "live")[0]?.status).toBe("passed");
  });
});

describe("testRule (approval gate)", () => {
  it("passes when every example behaves", () => {
    expect(testRule(depositRequired)).toEqual({ ok: true, failures: [], issues: [] });
  });

  it("reports failing examples", () => {
    const wrong = { ...depositRequired, tests: { shouldFlag: [confirming({ deposit: { type: "string" as const, empty: false } })], shouldNotFlag: [confirming({})] } };
    const report = testRule(wrong);
    expect(report.ok).toBe(false);
    expect(report.failures).toEqual([
      { case: "shouldFlag", index: 0 },
      { case: "shouldNotFlag", index: 0 },
    ]);
  });

  it("refuses rules without both kinds of example", () => {
    const { tests: _omit, ...noTests } = depositRequired;
    expect(testRule(noTests).ok).toBe(false);
    expect(testRule(noTests).issues.join()).toMatch(/shouldFlag/);
  });
});
