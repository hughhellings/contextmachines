// Traps for the look-only allowlist: prefixes of looking verbs, ticking a box, and choices that change records.
import assert from "node:assert/strict";
import { it } from "node:test";
import { viewOnlyGoal } from "../packages/scanner/src/tester/proof.ts";

const actions = [
  "Seed Dana and check Dana is listed", "Readmit Dana and check Dana is listed",
  "Selectively grant Dana access and check Dana is listed", "Viewer: grant Dana access and check Dana is listed",
  "Check the Newsletter box and check it is ticked", "Check the 'I agree' checkbox and verify it is checked",
  "Select Dana as admin and check Dana is admin", "Pick Dana for the team and check Dana is on the team",
  "Open a new account for Dana and check Dana is listed", "Open a support ticket titled Help and check it is listed",
  "Sign up as Dana and check Dana is in the Members list", "Select Annual billing and check the plan shows Annual",
];
const looks = [
  "Open the Active filter and check only pears is listed",
  "Select 15 March 2025 in the date picker and check it shows 03/15/2025",
  "Search for Manchester and check the page shows a weather forecast for Manchester",
  "Hover over the first user picture and check it shows name: user1",
];
it("an action that starts like a looking verb, ticks a box, or makes a choice that changes a record is not look-only", () => {
  for (const g of actions) assert.equal(viewOnlyGoal(g), false, g);
});
it("goals that only look, find, filter or pick a date are look-only", () => {
  for (const g of looks) assert.equal(viewOnlyGoal(g), true, g);
});
