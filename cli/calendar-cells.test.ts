// A date picker's days are drawn as table cells (role gridcell or cell, a pointer on each): the actor must
// get a number for each day, or it can step to the right month and then never pick the day. Big data
// tables must not flood the look, and a day drawn as a button stays the button. Our own small local page.
//   node --test cli/calendar-cells.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { act, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { compact, markClickable, observe, type Snapshot } from "../packages/scanner/src/tester/observe.ts";
import { makeMasker } from "../packages/scanner/src/tester/placeholders.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const refOf = (snap: Snapshot, role: string, name: RegExp) => [...snap.refs.values()].find((t) => t.role === role && name.test(t.name));

describe("compact: table parts a person clicks", () => {
  it("numbers a pointer gridcell (a day), not a plain data table's cells", () => {
    const yaml = [
      '- table [ref=e1]:',
      '  - row "Choose Monday, June 2nd" [ref=e2]:',
      '    - gridcell "Choose Monday, June 2nd" [ref=e3] [cursor=pointer]: "2"',
      '    - gridcell "Choose Tuesday, June 3rd" [ref=e4] [cursor=pointer]: "3"',
      '- table [ref=e10]:',
      '  - row "Ann 30" [ref=e11]:',
      '    - cell "Ann" [ref=e12]',
      '    - cell "30" [ref=e13]',
    ].join("\n");
    const snap = compact(yaml);
    assert.equal(snap.refs.get("e3")?.role, "gridcell");
    assert.equal(snap.refs.get("e3")?.name, "Choose Monday, June 2nd");
    assert.match(snap.text, /\[e4\] gridcell "Choose Tuesday, June 3rd": 3/);
    assert.ok(!snap.refs.has("e2"), "the row of days is not itself a number");
    assert.ok(!snap.refs.has("e12") && !snap.refs.has("e13") && !snap.refs.has("e11"), snap.text);
  });

  const grid = (label: string, ref: number, rows: number, cols: number, cell: (r: number, c: number) => string) => [
    `- grid "${label}" [ref=e${ref}]:`,
    ...Array.from({ length: rows }, (_, r) => [`  - row [ref=e${ref + 100 + r}]:`, ...Array.from({ length: cols }, (_, c) => `    - gridcell ${cell(r, c).replace("@", `[ref=e${ref + 1000 + r * cols + c}]`)}`)]).flat(),
  ];
  const count = (snap: Pick<Snapshot, "refs">) => [...snap.refs.values()].filter((t) => t.role === "gridcell").length;

  it("a small grid offers only its clickable cells: dead cells of a summary grid get no number", () => {
    const dead = grid("Totals", 1, 3, 4, (r, c) => `"t${r}${c}" @`);
    const month = grid("June", 2, 5, 7, (r, c) => `"${r * 7 + c + 1}" @ [cursor=pointer]`);
    const snap = compact([...dead, ...month].join("\n"), (s) => s, 20000);
    assert.equal(count(snap), 35);
    assert.ok(!snap.refs.has("e1000"), snap.text);
    assert.equal(snap.refs.get("e1014")?.role, "gridcell");
  });

  it("a small grid's plain cells marked clickable get a number", () => {
    const month = grid("June", 1, 2, 7, (r, c) => `"${r * 7 + c + 1}" @`);
    assert.equal(count(compact(month.join("\n"))), 0);
    const marked = markClickable(month.join("\n"), ["3", "9"]);
    const snap = compact(marked);
    assert.equal(count(snap), 2);
    assert.equal(snap.refs.get("e1003")?.name, "3");
  });

  it("a big data grid with a pointer on every cell offers none of them", () => {
    const big = grid("Orders", 1, 20, 5, (r, c) => `"order-${r}-${c}" @ [cursor=pointer]`);
    const snap = compact(big.join("\n"), (s) => s, 40000);
    assert.equal(count(snap), 0, snap.text);
  });

  it("a big grid that reads as a picker (two months of short days) offers its days", () => {
    const two = grid("June July", 1, 12, 7, (r, c) => `"Choose day ${r * 7 + c}" @ [cursor=pointer]: "${((r * 7 + c) % 31) + 1}"`);
    assert.equal(count(compact(two.join("\n"), (s) => s, 40000)), 84);
    // The same big grid with long cell words, but in a dialog (a popup picker): offered too.
    const inDialog = ['- dialog "Pick" [ref=e9]:', ...grid("Slots", 1, 12, 7, (r, c) => `"Slot ${r}-${c}" @ [cursor=pointer]`).map((l) => `  ${l}`)];
    assert.equal(count(compact(inDialog.join("\n"), (s) => s, 40000)), 84);
    // Bigger than any picker: none.
    const huge = grid("Year", 1, 30, 7, (r, c) => `"${((r * 7 + c) % 31) + 1}" @ [cursor=pointer]`);
    assert.equal(count(compact(huge.join("\n"), (s) => s, 40000)), 0);
  });

  it("a big table's pointer rows are bounded too; a small one's are offered", () => {
    const rows = (n: number) => ['- table "T" [ref=e1]:', ...Array.from({ length: n }, (_, r) => `  - row "Record ${r}" [ref=e${10 + r}] [cursor=pointer]`)].join("\n");
    assert.equal([...compact(rows(5)).refs.values()].filter((t) => t.role === "row").length, 5);
    assert.equal([...compact(rows(80), (s) => s, 40000).refs.values()].filter((t) => t.role === "row").length, 0);
  });

  it("a cell's [shows ...] words are masked like any control's", () => {
    const yaml = ['- grid "G" [ref=e1]:', '  - row [ref=e2]:', '    - gridcell "Pick" [ref=e3] [shows "SECRET-1"] [cursor=pointer]'].join("\n");
    const snap = compact(yaml, (s) => s.replace(/SECRET-1/g, "{{code}}"));
    assert.equal(snap.refs.get("e3")?.role, "gridcell");
    assert.doesNotMatch(snap.text, /SECRET-1/);
    assert.match(snap.text, /\{\{code\}\}/);
  });

  it("a day drawn as a button is the button; a clickable row's cells are the row", () => {
    const yaml = [
      '- grid [ref=e1]:',
      '  - row [ref=e2]:',
      '    - gridcell "15" [ref=e3]:',
      '      - button "15" [ref=e4]',
      '- table [ref=e5]:',
      '  - row "Invoice 7 Paid" [ref=e6] [cursor=pointer]:',
      '    - cell "Invoice 7" [ref=e7]',
      '    - cell "Paid" [ref=e8]',
      '  - row "Invoice 8 Due" [ref=e9]:',
      '    - cell "Invoice 8" [ref=e10]',
      '    - cell "Open" [ref=e11]:',
      '      - link "Open" [ref=e12]',
    ].join("\n");
    const snap = compact(yaml);
    assert.equal(snap.refs.get("e4")?.role, "button");
    assert.ok(!snap.refs.has("e3"));
    assert.equal(snap.refs.get("e6")?.role, "row");
    assert.ok(!snap.refs.has("e7") && !snap.refs.has("e8"));
    assert.ok(!snap.refs.has("e9") && !snap.refs.has("e11"), "a row with a link in it is not clicked as a row");
    assert.equal(snap.refs.get("e12")?.role, "link");
  });

  it("markClickable marks a named gridcell clickable only by its code", () => {
    const yaml = ['- table [ref=e1]:', '  - row [ref=e2]:', '    - gridcell "Choose June 9th" [ref=e3]: "9"', '    - gridcell "Choose June 10th" [ref=e4]: "10"'].join("\n");
    const out = markClickable(yaml, ["9"]);
    assert.match(out, /gridcell "Choose June 9th" \[ref=e3\] \[cursor=pointer\]: "9"/);
    assert.doesNotMatch(out, /e4\] \[cursor=pointer\]/);
    assert.equal(compact(out).refs.get("e3")?.role, "gridcell");
    assert.ok(!compact(out).refs.has("e4"));
  });

  it("markClickable still never marks a named generic (only the new table parts take a name)", () => {
    const yaml = ['- generic "Card" [ref=e1]: "Open"', '- generic [ref=e2]: "Open2"'].join("\n");
    const out = markClickable(yaml, ["Open", "Open2"]);
    assert.doesNotMatch(out, /e1\] \[cursor=pointer\]/);
    assert.match(out, /e2\] \[cursor=pointer\]/);
  });
});

// A react-datepicker-like popup: a text box, month buttons, and days as <div role=gridcell> with a
// pointer, in a role=grid (or role=table) of role=row: clicking a day sets the box and closes.
const PAGE = (wrap: string) => `<!doctype html><title>Dates</title><h1>Pick a date</h1>
<label for="d">Select Date</label> <input id="d" value="06/01/2025">
<div id="pop" hidden role="dialog" aria-label="Choose Date">
  <button id="prev" aria-label="Previous Month">‹</button><b id="cap"></b><button id="next" aria-label="Next Month">›</button>
  <div id="m" role="${wrap}"></div>
</div>
<style>.day{display:inline-block;width:2em;cursor:pointer}.wk{display:block}</style>
<script>
const names = ['January','February','March','April','May','June','July','August','September','October','November','December'];
let y = 2025, mo = 5;
const inp = document.getElementById('d'), pop = document.getElementById('pop'), m = document.getElementById('m');
const draw = () => {
  document.getElementById('cap').textContent = names[mo] + ' ' + y;
  const days = new Date(y, mo + 1, 0).getDate(); let html = '';
  for (let d = 1; d <= days; d++) {
    if ((d - 1) % 7 === 0) html += (d > 1 ? '</div>' : '') + '<div class="wk" role="row">';
    html += '<div class="day" role="gridcell" tabindex="-1" aria-label="Choose ' + names[mo] + ' ' + d + ', ' + y + '" data-d="' + d + '">' + d + '</div>';
  }
  m.innerHTML = html + '</div>';
};
inp.onclick = () => { pop.hidden = false; draw(); };
document.getElementById('prev').onclick = () => { mo--; if (mo < 0) { mo = 11; y--; } draw(); };
document.getElementById('next').onclick = () => { mo++; if (mo > 11) { mo = 0; y++; } draw(); };
m.onclick = (e) => { const d = e.target.closest('[data-d]'); if (!d) return; inp.value = String(mo + 1).padStart(2, '0') + '/' + String(d.dataset.d).padStart(2, '0') + '/' + y; pop.hidden = true; };
</script>`;

// Clickable table rows and cells: a row that deletes by its words is numbered like any row, and still never pressed.
const ROWS_PAGE = `<!doctype html><title>Orders</title><h1>Orders</h1><p id="out">none</p>
<style>[role=row],[role=gridcell]{cursor:pointer}</style>
<div role="table" aria-label="Orders">
  <div role="row" onclick="out.textContent='opened 7'"><div role="cell">Order 7</div><div role="cell">Paid</div></div>
  <div role="row"><div role="gridcell" onclick="out.textContent='deleted'">Delete order 8</div></div>
</div>`;

let browser: Browser;
let server: Server;
let origin = "";
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url === "/rows" ? ROWS_PAGE : PAGE(req.url === "/table" ? "table" : "grid"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server.close(() => r()));
});
const actCtx = (page: Page): ActContext => ({ page, start: origin, allowHosts: ["127.0.0.1"], values: { vars: {}, given: "" }, mask: makeMasker(), offSite: () => undefined });

describe("a date picker's days on a page", () => {
  for (const wrap of ["grid", "table"]) {
    it(`steps back to March and clicks day 15 by its number (days in a role=${wrap})`, async () => {
      const ctx = await browser.newContext();
      try {
        const page = await ctx.newPage();
        await page.goto(`${origin}/${wrap}`);
        const c = actCtx(page);
        let snap = await observe(page);
        const box = refOf(snap, "textbox", /Select Date/)!;
        assert.ok(box, snap.text);
        assert.ok(!("error" in (await act(c, { type: "click", ref: box.ref }, box))));
        for (let k = 0; k < 3; k++) {
          snap = await observe(page, undefined, snap);
          const prev = refOf(snap, "button", /Previous Month/)!;
          assert.ok(!("error" in (await act(c, { type: "click", ref: prev.ref }, prev))));
        }
        snap = await observe(page, undefined, snap);
        const day = refOf(snap, "gridcell", /^Choose March 15, 2025$/);
        assert.ok(day, `day 15 has a number:\n${snap.text}`);
        const r = await act(c, { type: "click", ref: day.ref }, day);
        assert.ok(!("error" in r) && !("blocked" in r), JSON.stringify(r));
        assert.equal(await page.inputValue("#d"), "03/15/2025");
      } finally {
        await ctx.close();
      }
    });
  }
});

describe("clickable table parts keep every safety rule", () => {
  it("a pointer row opens; a pointer row that deletes is numbered but refused", async () => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      await page.goto(`${origin}/rows`);
      const c = actCtx(page);
      const snap = await observe(page);
      const del = [...snap.refs.values()].find((t) => /Delete order 8/.test(t.name));
      assert.ok(del, snap.text);
      const r = await act(c, { type: "click", ref: del.ref }, del);
      assert.ok("blocked" in r, JSON.stringify(r));
      assert.equal(await page.textContent("#out"), "none");
      const row = [...snap.refs.values()].find((t) => /Order 7/.test(t.name));
      assert.ok(row, snap.text);
      assert.ok(!("error" in (await act(c, { type: "click", ref: row.ref }, row))));
      assert.equal(await page.textContent("#out"), "opened 7");
    } finally {
      await ctx.close();
    }
  });
});
