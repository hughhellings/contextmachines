// Long widgets: a date picker stepped month by month, and a row of
// plan cards that show the pick only by their look. The actor is told what each press changed (the
// month's new name, a value a picker set, the card that now looks picked), a calendar's arrows give their
// turn back, and the loop guard counts a changed field value as a change. Hints only: never a pass.
// Our own small local pages.
//   node --test cli/widget-turns.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { widgetNavPress } from "../packages/scanner/src/tester/intent.ts";
import { changeOf, markPicked, observe, valuesChanged } from "../packages/scanner/src/tester/observe.ts";
import { loopGuard, type Turn } from "../packages/scanner/src/tester/run.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";

const PAGES: Record<string, string> = {
  // Plan cards: plain divs, the picked one drawn with a blue border and background, no ARIA state.
  "/plans": `<!doctype html><title>Plan</title><style>
.card{display:inline-block;width:120px;padding:14px 0;text-align:center;border:1px solid #ccc;border-radius:8px;cursor:pointer;user-select:none}
.card.on{border:2px solid #2563eb;background:#eff4ff}</style>
<h1>Plan</h1><div id="row"><div class="card">Solo</div><div class="card">Studio</div><div class="card">Enterprise</div></div>
<p id="err">Plan does not match the brief</p>
<script>for (const c of document.querySelectorAll('.card')) c.onclick = () => { for (const d of document.querySelectorAll('.card')) d.classList.toggle('on', d === c); };</script>`,
  // Three toolbar buttons that only change colour on hover: a hover isn't a pick.
  "/hover": `<!doctype html><title>Tools</title><style>
button{width:100px;height:32px;border:1px solid #999;background:#fff}button:hover{background:#eee}</style>
<div><button>Bold</button><button>Italic</button><button>Underline</button></div>`,
  // Cancel and a primary Save: two buttons drawn unlike each other aren't a picker's row.
  "/two": `<!doctype html><title>Form</title><style>button{width:100px;height:32px;border:1px solid #999;background:#fff}.primary{background:#111;color:#fff;border-color:#111}</style>
<div><button>Cancel</button><button class="primary">Save</button></div>`,
  // A month picker whose arrows change the month, and a day that sets a read-only box.
  "/calendar": `<!doctype html><title>Book</title>
<input id="d" placeholder="Select date" readonly>
<div><button id="p">‹</button> <span id="m"></span> <button id="n">›</button></div><div id="days"></div>
<script>
const names = ['January','February','March','April','May','June','July','August','September','October','November','December'];
let mo = 5; const draw = () => { document.getElementById('m').textContent = names[mo] + ' 2026'; const n = new Date(2026, mo + 1, 0).getDate(); const g = document.getElementById('days'); g.innerHTML = '';
  for (let i = 1; i <= n; i++) { const b = document.createElement('button'); b.textContent = String(i); b.onclick = () => { document.getElementById('d').value = '2026-' + String(mo + 1).padStart(2, '0') + '-' + String(i).padStart(2, '0'); }; g.appendChild(b); } };
document.getElementById('p').onclick = () => { mo--; draw(); }; document.getElementById('n').onclick = () => { mo++; draw(); }; draw();
</script>`,
};

let browser: Browser;
let server: Server;
let origin = "";
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(PAGES[req.url ?? ""] ?? "<!doctype html><p>none</p>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
});

const open = async (path: string): Promise<Page> => {
  const page = await browser.newPage();
  await page.goto(`${origin}${path}`);
  return page;
};

describe("a pick shown only by its look", () => {
  it("marks the card that looks picked, and says so as the press's change", async () => {
    const page = await open("/plans");
    const a = await observe(page);
    assert.doesNotMatch(a.text, /looks selected/);
    await page.getByText("Studio", { exact: true }).click();
    const b = await observe(page, undefined, a);
    assert.match(b.text, /"Studio" \[looks selected\]/);
    assert.doesNotMatch(b.text, /"Solo" \[looks selected\]/);
    assert.notEqual(a.keys, b.keys);
    assert.match(changeOf(a, b), /now item "Studio" \[looks selected\]/);
    // Pressed again: nothing changed, and the loop guard's fingerprint says so.
    await page.getByText("Studio", { exact: true }).click();
    const c = await observe(page, undefined, b);
    assert.equal(c.keys, b.keys);
    assert.equal(changeOf(b, c), "→ no change on the page");
    await page.close();
  });
  it("trap: a hover alone isn't a pick", async () => {
    const page = await open("/hover");
    await page.getByRole("button", { name: "Italic" }).hover();
    const s = await observe(page);
    assert.doesNotMatch(s.text, /looks selected/);
    await page.close();
  });
  it("trap: a primary button beside Cancel isn't a picked choice", async () => {
    const page = await open("/two");
    const s = await observe(page);
    assert.doesNotMatch(s.text, /looks selected/);
    await page.close();
  });
  it("markPicked marks only the row drawn at the box", () => {
    const yaml = '- generic [ref=e2] [cursor=pointer] [box=10,10,100,40]: Solo\n- generic [ref=e3] [cursor=pointer] [box=120,10,100,40]: Studio';
    const out = markPicked(yaml, [[120, 10, 100, 40]]);
    assert.match(out, /e3\] \[cursor/);
    assert.equal(out.split("\n")[0], yaml.split("\n")[0]);
    assert.match(out.split("\n")[1]!, /\[looks selected\] \[ref=e3\]/);
  });
});

describe("a date picker stepped month by month", () => {
  it("says the month's new name when a day came or went, and the value a day set", async () => {
    const page = await open("/calendar");
    let s = await observe(page);
    const said: string[] = [];
    for (let k = 0; k < 3; k++) {
      await page.locator("#n").click();
      const t = await observe(page, undefined, s);
      said.push(changeOf(s, t));
      s = t;
    }
    assert.match(said[0]!, /July 2026/); // June (30) → July (31): one day came
    assert.match(said[1]!, /August 2026/); // July → August: the same days
    assert.match(said[2]!, /September 2026/); // August (31) → September (30): one day went
    await page.getByRole("button", { name: "17", exact: true }).click();
    const t = await observe(page, undefined, s);
    assert.match(changeOf(s, t), /a field's value changed: now text box "Select date" = "2026-09-17"/);
    await page.close();
  });
  it("a calendar's arrow or a stepper's key gives its turn back; other presses don't", () => {
    assert.equal(widgetNavPress("Clicking on '›' button"), true);
    assert.equal(widgetNavPress("Clicking on '‹ month' item"), true);
    assert.equal(widgetNavPress("Clicking on 'Next month' button"), true);
    assert.equal(widgetNavPress("Clicking on '+' item"), true);
    assert.equal(widgetNavPress("Clicking on 'Next' button"), false);
    assert.equal(widgetNavPress("Clicking on 'Place order' button"), false);
    assert.equal(widgetNavPress("Filling 'x' into textbox"), false);
  });
});

describe("a changed field value", () => {
  it("valuesChanged lists the values that are new", () => {
    assert.deepEqual(valuesChanged(['text box "Date" = ""'], ['text box "Date" = "2026-09-17"']), ['text box "Date" = "2026-09-17"']);
    assert.deepEqual(valuesChanged(['text box "Date" = "a"'], ['text box "Date" = "a"']), []);
  });
  it("trap: the loop guard still stops the same press on an unchanged page", () => {
    const t = (): Turn => ({ key: "click e5", type: "click", label: "Clicking on 'Studio' item", keys: "k1", screen: "s", result: "no change" });
    assert.ok(loopGuard([t(), t(), t()]));
    // A press whose value changed the fingerprint each time isn't the same page again.
    assert.equal(loopGuard([{ ...t(), keys: "k1", result: "changed" }, { ...t(), keys: "k2", result: "changed" }, { ...t(), keys: "k3", result: "changed" }]), undefined);
  });
});
