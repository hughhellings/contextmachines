// Rows counted right by the proof and the named-control guard, on our own small local pages.
// - A delete's reload proof counts a row once, not once for its text and again for its own
//   "Delete <name>" button ("shows 0 times, 2 fewer than before: more than one went").
// - The named-control guard counts the words a control shows ([shows "Docs"] on a link named
//   "Documentation"), in later steps too.
// - A guessed text check on something the goal never names ("Total: $42.50") that fails while the
//   goal's typed values show is NOT SURE, never a FAIL.
//   node --test cli/row-proof.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { namedControlMissing, shownNames } from "../packages/scanner/src/tester/run.ts";
import { unaskedCheckMissed } from "../packages/scanner/src/tester/judge.ts";
import { fold, goneByRow, judgeProof, proveWrite, readBare, readFields, readPlain, urlKey, WriteWatch, type ProofAct, type Reading } from "../packages/scanner/src/tester/proof.ts";

describe("goneByRow and judgeProof (a row named twice: its text and its own button)", () => {
  const gone = { kind: "gone" as const, values: ["Seeded expense 1"], since: 1, press: 1 };
  const page = (n: number) => new Map([["http://s/", new Map([["Seeded expense 1", n]])]]);
  it("one row with its own Delete button gone: held, naming the row", () => {
    const p = judgeProof(gone, page(2), [{ url: "http://s/", counts: { "Seeded expense 1": 0 }, bare: { "Seeded expense 1": 0 } }], { bareBefore: page(1) });
    assert.equal(p.status, "held");
    assert.match(p.why, /the row "Seeded expense 1" shows 0 times .* one fewer than before the delete \(1\)/);
  });
  it("trap: two rows of that name (each with its button) both gone: not held", () => {
    const p = judgeProof(gone, page(4), [{ url: "http://s/", counts: { "Seeded expense 1": 0 }, bare: { "Seeded expense 1": 0 } }], { bareBefore: page(2) });
    assert.equal(p.status, "failed");
    assert.match(p.why, /more than one went/);
  });
  it("trap: the row's text still shows (only its button went): not held", () => {
    assert.equal(goneByRow("X", 2, 1, 1, 1), undefined);
    const p = judgeProof(gone, page(4), [{ url: "http://s/", counts: { "Seeded expense 1": 2 }, bare: { "Seeded expense 1": 2 } }], { bareBefore: page(2) });
    assert.notEqual(p.status, "held");
  });
  it("trap: one row's text went but more mentions went than that row had: not held", () => {
    // 3 mentions over 2 rows before; 0 after while 1 row's text remains impossible, but 3 -> 0 with bare 2 -> 1 is more than a row's share.
    assert.equal(goneByRow("X", 4, 0, 2, 1), undefined);
  });
  it("with no bare counts, nothing changes", () => {
    assert.match(judgeProof(gone, page(2), [{ url: "http://s/", counts: { "Seeded expense 1": 0 } }]).why, /more than one went/);
  });
});

describe("shownNames and the named-control guard", () => {
  const snap = `- heading "Controls" [level=1]\n- link "Documentation" [shows "Docs"] [ref=e4]\n- button "Save" [ref=e5]`;
  it("reads the words a control shows beside its name", () => {
    assert.deepEqual(shownNames(snap), [{ role: "link", name: "Docs" }]);
  });
  it("the Docs link counts as seen by what it shows", () => {
    const seen = [{ role: "link", name: "Documentation" }];
    assert.equal(namedControlMissing("open the Docs link, then go back to the controls page", "Go back from the Docs page", seen)?.name, "Docs");
    assert.equal(namedControlMissing("open the Docs link, then go back to the controls page", "Go back from the Docs page", [...seen, ...shownNames(snap)]), undefined);
  });
  it("trap: a control that shows other words is still missing", () => {
    const other = shownNames(`- link "Documentation" [shows "Guide"] [ref=e4]`);
    assert.equal(namedControlMissing("open the Docs link", "Open the Docs link", [{ role: "link", name: "Documentation" }, ...other])?.name, "Docs");
  });
});

describe("unaskedCheckMissed (a guessed check the goal never names)", () => {
  const goal = 'file an expense "Team lunch" of 42.50 in the Meals category and wait until the app confirms it saved';
  const before = "Expense claims Seeded expense 2 — $20.00 (Travel) Total: $20.00";
  const now = "Expense claims Seeded expense 2 — $20.00 (Travel) Team lunch — $42.50 (Meals) Total: $62.50";
  it("the goal's typed values show: the guess (a total) may be what was wrong", () => {
    assert.deepEqual(unaskedCheckMissed("Total: $42.50", goal, ["Team lunch", "42.50"], before, now), ["Team lunch", "42.50"]);
  });
  it("trap: the goal names the total: its FAIL stands", () => {
    assert.equal(unaskedCheckMissed("Total: $42.50", `${goal}, then check the total`, ["Team lunch", "42.50"], before, now), undefined);
  });
  it("trap: the typed values don't show (the save didn't take): its FAIL stands", () => {
    assert.equal(unaskedCheckMissed("Total: $42.50", goal, ["Team lunch", "42.50"], before, before), undefined);
  });
  it("trap: nothing typed from the goal: its FAIL stands", () => {
    assert.equal(unaskedCheckMissed("Total: $42.50", goal, ["something else"], before, `${now} something else`), undefined);
  });
});

// A page like the bench's expense list: each row "<name> — $n" with its own "Delete <name>" button and a
// confirm dialog; the server keeps the rows. mode=both deletes every row of that name (a bug).
let browser: Browser;
let server: Server;
let base = "";
const state: Record<string, string[]> = {};
const PAGE = (id: string, mode: string) => `<!doctype html><title>Expenses</title><h1>Expense claims</h1><ul id="list"></ul>
<dialog id="confirm"><p id="ct"></p><button id="yes">Delete</button><button id="no">Keep</button></dialog>
<script>
let pending = null;
async function refresh() {
  const rows = await (await fetch('/${id}/api')).json();
  const list = document.getElementById('list'); list.innerHTML = '';
  rows.forEach((name, i) => {
    const li = document.createElement('li'); const s = document.createElement('span'); s.textContent = name + ' — $' + (10 * (i + 1)) + '.00';
    const b = document.createElement('button'); b.textContent = 'Delete ' + name;
    b.onclick = () => { pending = i; document.getElementById('ct').textContent = 'Delete "' + name + '"?'; document.getElementById('confirm').showModal(); };
    li.append(s, ' ', b); list.append(li);
  });
}
document.getElementById('yes').onclick = async () => { await fetch('/${id}/api/' + pending + '?mode=${mode}', { method: 'DELETE' }); document.getElementById('confirm').close(); await refresh(); };
refresh();
</script>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const [, id, api, at] = u.pathname.split("/");
    const rows = (state[id!] ??= []);
    if (api === "api" && req.method === "DELETE") {
      const name = rows[Number(at)];
      state[id!] = u.searchParams.get("mode") === "both" ? rows.filter((r) => r !== name) : rows.filter((_, i) => i !== Number(at));
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
      return;
    }
    if (api === "api") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(rows));
      return;
    }
    res.writeHead(200, { "content-type": "text/html" }).end(PAGE(id!, u.searchParams.get("mode") ?? ""));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
});

async function deleteRun(id: string, rows: string[], mode: string, name: string) {
  state[id] = [...rows];
  const context = await browser.newContext();
  try {
    const p = await context.newPage();
    const url = `${base}/${id}/?mode=${mode}`;
    await p.goto(url);
    await p.getByRole("button", { name: `Delete ${name}` }).first().waitFor();
    const onSite = (u: string) => u.startsWith(base);
    const writes = new WriteWatch(p, onSite);
    const readings: Reading[] = [];
    const acts: ProofAct[] = [];
    const steps: ((pg: Page) => Promise<ProofAct>)[] = [
      async (pg) => (await pg.getByRole("button", { name: `Delete ${name}` }).first().click(), { seq: 0, type: "click", role: "button", name: `Delete ${name}` }),
      async (pg) => (await pg.locator("#yes").click(), { seq: 0, type: "click", role: "button", name: "Delete" }),
    ];
    let lastActionAt = Date.now();
    for (const [seq, step] of steps.entries()) {
      readings.push({ seq, url: urlKey(p.url()), text: await readPlain(p), fields: await readFields(p), bare: await readBare(p) });
      writes.begin(seq);
      const a = await step(p);
      await p.waitForTimeout(300);
      writes.end();
      lastActionAt = Date.now();
      acts.push({ ...a, seq });
    }
    return await proveWrite({ goal: `delete "${name}" and confirm the deletion in the dialog`, acts, readings, requests: writes.list, endUrl: p.url(), endText: await readPlain(p), lastActionAt, browser, from: context, onSite, viewport: p.viewportSize(), watchMs: 1500 });
  } finally {
    await context.close();
  }
}

describe("a delete's reload proof on a list whose rows carry their own Delete <name> button", () => {
  it("readBare leaves the buttons' words out", async () => {
    state.r0 = ["Seeded expense 1"];
    const p = await browser.newPage();
    try {
      await p.goto(`${base}/r0/`);
      await p.getByRole("button", { name: "Delete Seeded expense 1" }).waitFor();
      assert.equal((await readPlain(p)).split(fold("Seeded expense 1")).length - 1, 2);
      assert.equal((await readBare(p)).split(fold("Seeded expense 1")).length - 1, 1);
    } finally {
      await p.close();
    }
  });
  it("one of two rows deleted: held, and the proof names the row", async () => {
    const p = await deleteRun("r1", ["Seeded expense 1", "Seeded expense 2"], "", "Seeded expense 1");
    assert.equal(p.status, "held", p.why);
    assert.match(p.why, /the row "Seeded expense 1"/);
  });
  it("trap: two rows of that name, and the delete took both: not held", async () => {
    const p = await deleteRun("r2", ["Lunch", "Lunch", "Taxi"], "both", "Lunch");
    assert.notEqual(p.status, "held", p.why);
  });
});
