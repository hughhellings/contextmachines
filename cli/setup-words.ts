/**
 * A test's setup (like test fixtures and prep tests): the words the app and the terminal
 * both say about it, where its saved clicks live, and the BLOCKED result of a test whose setup didn't pass.
 */
import { basename, dirname, join } from "node:path";
import type { TestResult } from "../packages/scanner/src/tester/types.ts";

/** How a setup step is labelled in the job's list. */
export const setupArea = (f: { role: "before" | "after"; key?: string }) => `${f.role === "before" ? "Setup before" : "Clean-up after"} the ${f.key === "group" ? "group" : "test"}`;

/** Why a test after a setup that didn't pass wasn't run. */
export const setupFailedWords = (words: string) => `TEST_SETUP_FAILED: the setup before it ("${words.slice(0, 160)}") didn't pass, so this test wasn't run. Open the setup's run to see why, change its words, then run it again.`;

/** What the test's AI is told about the setup that ran before it. */
export const setupDoneWords = (words: string) => `The setup before this test has already been done and passed: "${words.slice(0, 500)}". Use what it made (for example, pick the record or account it made) rather than making another.`;

/** Where a setup step's clicks are kept: beside the tests, in a setup folder that never lists as tests. */
export const setupPathFor = (testPath: string) => join(dirname(testPath), "setup", basename(testPath));

/** The BLOCKED TEST_SETUP_FAILED result of a test whose setup didn't pass (or was never saved): written like any run. */
export function setupBlockedResult(goal: string, url: string, why: string, startedAt = new Date().toISOString()): TestResult {
  return { goal, url, verdict: "blocked", code: "TEST_SETUP_FAILED", steps: [{ n: 1, title: goal, intent: goal, check: { kind: "none" }, verdict: "blocked", reason: why, actions: [], ms: 0, at: 0 }], passed: 0, ms: 0, startedAt, actions: 0, friction: [] } as TestResult;
}
