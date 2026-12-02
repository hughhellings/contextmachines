import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settleWithin } from "../packages/scanner/src/tester/screencast.ts";

describe("stopping the live screen", () => {
  it("lets go of a browser call that never answers (a closed browser on Windows)", async () => {
    const t0 = Date.now();
    await settleWithin(new Promise(() => {}), 200);
    const took = Date.now() - t0;
    assert.ok(took >= 150 && took < 2000, `took ${took} ms`);
  });
  it("waits for a call that answers, and ignores its failure", async () => {
    let done = false;
    await settleWithin(new Promise((r) => setTimeout(() => { done = true; r(undefined); }, 50)), 5000);
    assert.equal(done, true);
    await settleWithin(Promise.reject(new Error("Target closed")), 5000);
  });
});
