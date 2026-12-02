import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { tidyAway } from "../packages/scanner/src/tester/record.ts";

describe("tidying the video scratch folder", () => {
  it("removes the folder", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "cm-tidy-")), ".video");
    mkdirSync(dir);
    tidyAway(dir);
    assert.equal(existsSync(dir), false);
  });
  it("never fails the run when the folder is still held (Windows EPERM)", () => {
    const held = Object.assign(new Error("EPERM, Permission denied"), { code: "EPERM" });
    let asked: unknown;
    assert.doesNotThrow(() => tidyAway("/nowhere/.video", ((_p: string, o: unknown) => { asked = o; throw held; }) as never));
    assert.deepEqual(asked, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
});
