// The engine's reasons as a person reads them on the run screens (result.ts and live.ts each carry the same
// plainReason inside render, as the page gets render's source text and nothing it imports).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const copyOf = (file: string) => {
  const src = readFileSync(join(here, file), "utf8");
  const m = /\n( *)function plainReason\(raw: string \| undefined\): string \{\n[\s\S]*?\n\1\}\n/.exec(src);
  assert.ok(m, "plainReason is in " + file);
  return m[0].trim();
};

let plainReason: (raw: string | undefined) => string;
let dir = "";
before(async () => {
  dir = mkdtempSync(join(tmpdir(), "plain-reason-"));
  const f = join(dir, "plain.ts");
  writeFileSync(f, "export " + copyOf("result.ts") + "\n");
  plainReason = (await import(pathToFileURL(f).href)).plainReason;
});
after(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

describe("plainReason (the run screens' step reasons)", () => {
  it("is the same copy on the result screen and the live screen", () => {
    assert.equal(copyOf("live.ts"), copyOf("result.ts"));
  });

  it("drops a leading internal code", () => {
    const s = plainReason("ACCOUNT_NOT_CHOSEN: This test signs in as admin, and there's no admin account on this address.");
    assert.equal(s, "This test signs in as admin, and there's no admin account on this address.");
    assert.doesNotMatch(plainReason("SEED_DATA_MISSING: the site refused it"), /SEED_DATA_MISSING/);
    assert.doesNotMatch(plainReason("TEST_SETUP_FAILED: the Before step failed"), /TEST_SETUP_FAILED/);
  });

  it("says a draft's weak check in plain words, and where to change it", () => {
    const s = plainReason("this draft's step's check (the address contains \"/notes\") proves nothing: its check already held before the step; the draft is kept, so give its step a check that only holds once it's done");
    assert.match(s, /^This step's check \(the address contains "\/notes"\) can't show the step worked: its check was already true before the step\./);
    assert.match(s, /Your test is saved as a draft: open it and change this step's check/);
    assert.doesNotMatch(s, /proves nothing|the draft is kept|draft's step's/);
    const idle = plainReason("this draft's step did nothing, and it measured only what was there before it; the draft is kept, so give its step a check that only holds once it's done");
    assert.match(idle, /^This step did nothing, and its check only looked at what was there before it\. Your test is saved as a draft/);
  });

  it("never shows words meant for the AI or element numbers", () => {
    const s = plainReason("the AI's answers couldn't be used: \"\" isn't an element on the page now: use a number from the latest snapshot, like e12");
    assert.equal(s, "The AI kept pointing at something that isn't on the page, so this step couldn't be done. Try running it again, or make the step's wording more specific.");
    assert.match(plainReason("the AI's answers couldn't be used: navigate needs a url"), /^The AI kept giving actions the tester couldn't carry out/);
    const j = plainReason("The page outline lists exactly two buttons named \"Delete\" (e18 and e19), so it can't pick one");
    assert.equal(j, "The page lists exactly two buttons named \"Delete\", so it can't pick one.");
    assert.equal(plainReason("the e2e flow (e12) was cut"), "The e2e flow was cut.");
  });

  it("says a failed check as an expectation, and what the tester saw", () => {
    const s = plainReason("the check didn't hold: the page shows \"milk\" (the AI was stuck: The Active filter shows no todos, so it correctly does not appear)");
    assert.equal(s, "The check didn't hold. Expected: the page shows \"milk\". What the tester saw: The Active filter shows no todos, so it correctly does not appear.");
    assert.equal(plainReason("the AI was stuck: no Save button"), "What the tester saw: no Save button.");
  });

  it("starts with a capital and ends with a full stop; empty stays empty", () => {
    assert.equal(plainReason("the AI judge wasn't sure: the list looked the same"), "The AI judge wasn't sure: the list looked the same.");
    assert.equal(plainReason("Done already."), "Done already.");
    assert.equal(plainReason(""), "");
    assert.equal(plainReason(undefined), "");
  });
});
