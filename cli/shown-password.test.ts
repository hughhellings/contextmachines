// A page whose password box shows what is typed (a planted bug): on a local or test site
// a test account's password may go in, said as the site's defect; on a real site it never does.
//   node --test cli/shown-password.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SHOWN_PASSWORD_NOTE, valueFor, visibleTestPassword } from "../packages/scanner/src/tester/act.ts";

const box = (attrs: Record<string, string>, label = "") => ({
  evaluate: async <R>(f: (e: Element) => R): Promise<R> => f({ getAttribute: (k: string) => attrs[k] ?? null, name: attrs.name ?? "", id: attrs.id ?? "", labels: label ? [{ textContent: label }] : [] } as unknown as Element),
});
const values = { vars: { password: "pw-made-up-1" }, given: "" };

describe("a password box that shows what is typed", () => {
  it("on a local site, a box labelled Password counts", async () => {
    assert.equal(await visibleTestPassword(box({ id: "pw" }, "Password"), "http://127.0.0.1:4275/login"), true);
    assert.equal(await visibleTestPassword(box({ name: "passcode" }), "http://localhost:3000/"), true);
  });
  it("TRAP never on a real site", async () => {
    assert.equal(await visibleTestPassword(box({ id: "pw" }, "Password"), "https://shop.example.com/login"), false);
  });
  it("TRAP a box that isn't named a password box doesn't count", async () => {
    assert.equal(await visibleTestPassword(box({ id: "email" }, "Email"), "http://127.0.0.1:4275/login"), false);
  });
  it("valueFor types it only when the box was found to be such a box", () => {
    assert.ok("refused" in valueFor("{password}", values, false));
    assert.deepEqual(valueFor("{password}", values, false, true), { value: "pw-made-up-1" });
    assert.match(SHOWN_PASSWORD_NOTE, /shows what is typed/);
  });
});
