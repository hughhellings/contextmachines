// Tracker storage is not a save: analytics scripts (Google Analytics, Meta pixel, Hotjar, Segment, Mixpanel,
// PostHog, Amplitude, Optimizely, Plausible, Clarity) write their own cookies and keys on every visit. They
// count the visit; they never keep what the person made. So the browser-storage fingerprint (proof.ts keptNow)
// leaves them out, and a page that keeps a change only on screen still reads as page only (seen in this
// session) when the only thing new in the browser is a tracker's cookie or key.
// TRAPS (twins that stay strict): a page that writes its own local-storage key or its own cookie and draws
// nothing from it on reload stays NOT SURE, and so does one that writes only its own session-storage key; a page that really keeps the rows passes as kept in this browser.
//   node --test cli/tracker-storage.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { BROWSER_KEPT, PAGE_ONLY_SEEN, TRACKER_KEY, withoutTrackers } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("tracker cookies and keys (pure)", () => {
  it("TRACKER_KEY: the well-known analytics names", () => {
    for (const n of ["_ga", "_ga_T3XWXPZX5B", "_gid", "_gat", "_gat_UA-1234-1", "_gcl_au", "__utma", "__utmz", "_fbp", "_fbc", "_hjSessionUser_123", "_hjid", "_clck", "_clsk", "_uetsid", "_uetvid", "ajs_anonymous_id", "ajs_user_id", "mp_abc123_mixpanel", "ph_phc_xyz_posthog", "AMP_1a2b3c4d5e", "amp_1a2b3c", "amplitude_id_abc", "optimizelyEndUserId", "optimizely_data", "optimizelySegments", "plausible_ignore", "_hjSession_42", "_hjIncludedInSessionSample", "amplitude_unsent"]) assert.ok(TRACKER_KEY.test(n), n);
  });
  it("TRAP an app's own names still count", () => {
    for (const n of ["todos", "todos-react", "rows", "cart", "session", "sid", "_csrf", "_session_id", "ga", "gid", "_gallery", "_gadget", "_g", "hj", "_h", "amp_settings", "ajs", "mp_cart", "mixpanel", "posthog", "draft", "theme", "_fbpx", "__utm", "auth_token", "_hj", "amplitudeLevel", "amplitude", "_hjson", "_hjson_cache", "optimizer", "optimizelyish", "plausible", "plausibleDeniability"]) assert.ok(!TRACKER_KEY.test(n), n);
  });
  it("withoutTrackers: drops tracker cookies and keys, and an origin left holding nothing; keeps everything else", () => {
    const state = {
      cookies: [{ name: "_ga", value: "1" }, { name: "sid", value: "2" }],
      origins: [
        { origin: "http://a", localStorage: [{ name: "_hjSession", value: "x" }, { name: "todos", value: "[]" }] },
        { origin: "http://b", localStorage: [{ name: "ajs_anonymous_id", value: "y" }] },
        { origin: "http://c", localStorage: [{ name: "amplitude_x", value: "z" }], indexedDB: [{ name: "app" }] },
      ],
    };
    assert.deepEqual(withoutTrackers(state), {
      cookies: [{ name: "sid", value: "2" }],
      origins: [
        { origin: "http://a", localStorage: [{ name: "todos", value: "[]" }] },
        { origin: "http://c", localStorage: [], indexedDB: [{ name: "app" }] },
      ],
    });
    assert.deepEqual(withoutTrackers({ cookies: [{ name: "_gid", value: "1" }], origins: [] }), withoutTrackers({ cookies: [], origins: [] }), "only trackers: the same as nothing");
  });
});

// ---------------------------------------------------------------------------------------------
// Local pages: a list that adds a row on screen. Every page runs a made-up tracker that writes analytics
// cookies, local and session storage keys on load and on every click, with a fresh timestamp each time.
//   "mem":    rows only in memory (gone on reload)
//   "own":    rows only in memory, and the app writes its own local-storage key (a count) on add
//   "cookie": rows only in memory, and the app writes its own cookie on add
//   "session": rows only in memory, and the app writes its own session-storage key (a draft) on add
//   "local":  rows kept in local storage and drawn on load
//   "plain":  rows only in memory, no tracker (the baseline)

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];

const tracker = `
const hit = () => {
  const t = Date.now() + '.' + Math.random().toString(36).slice(2, 8);
  document.cookie = '_ga=GA1.1.' + t + '; path=/';
  document.cookie = '_ga_ABC123XYZ=GS1.1.' + t + '; path=/';
  document.cookie = '_gid=GA1.1.' + t + '; path=/';
  document.cookie = '_fbp=fb.1.' + t + '; path=/';
  try { localStorage.setItem('_hjSessionUser_42', t); localStorage.setItem('ajs_anonymous_id', t); localStorage.setItem('mp_abc_mixpanel', t); } catch {}
  try { sessionStorage.setItem('_hjSession_42', t); sessionStorage.setItem('amplitude_unsent', t); } catch {}
};
hit();
document.addEventListener('click', () => setTimeout(hit, 50), true);
`;

const list = (mode: string) => `<!doctype html><html><head><title>Addresses</title></head><body><main>
<h1>My addresses</h1><ul id="list"><li>Home 12 Rosewood Lane</li></ul>
<input placeholder="Label" id="label"> <button id="add">Add address</button>
<script>
${mode === "plain" ? "" : tracker}
const ul = document.getElementById('list');
const draw = (t) => { const li = document.createElement('li'); li.textContent = t; ul.append(li); };
${mode === "local" ? "for (const t of JSON.parse(localStorage.getItem('rows') || '[]')) draw(t);" : ""}
document.getElementById('add').addEventListener('click', () => {
  const v = document.getElementById('label').value.trim(); if (!v) return;
  draw(v);
  ${mode === "local" ? "const rows = JSON.parse(localStorage.getItem('rows') || '[]'); rows.push(v); localStorage.setItem('rows', JSON.stringify(rows));" : ""}
  ${mode === "own" ? "localStorage.setItem('count', String(ul.children.length));" : ""}
  ${mode === "session" ? "sessionStorage.setItem('draft', v);" : ""}
  ${mode === "cookie" ? "document.cookie = 'last_added=' + encodeURIComponent(v) + '; path=/';" : ""}
  document.getElementById('label').value = '';
});
</script></main></body></html>`;

before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const [, , mode = ""] = u.pathname.split("/");
    res.writeHead(200, { "content-type": "text/html" });
    res.end(list(mode));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const reEsc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${reEsc(name)}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 2000)}`);
  return m[1]!;
};
type Move = (i: DecideInput) => Action;
const done: Move = () => ({ type: "done" }) as Action;

async function go(path: string) {
  const left: Move[] = [(i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Label"), value: "Cabin 7" }), (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Add address") }), done];
  const steps: PlannedStep[] = [{ title: "Add the Cabin 7 address", intent: 'Type "Cabin 7" into Label and press Add address.', check: { kind: "text_visible", text: "Cabin 7" } }];
  const brain: TesterBrain = {
    async plan() {
      return steps;
    },
    async decide(i: DecideInput) {
      return (left.shift() ?? done)(i);
    },
  };
  const d = mkdtempSync(join(tmpdir(), "cm-tracker-storage-"));
  dirs.push(d);
  return runTest({ goal: 'add a new address labelled "Cabin 7"', url: `${origin}/${path}`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, on: () => {} });
}
const dump = (r: { result: unknown }) => JSON.stringify(r.result, null, 1).slice(0, 4000);
const SEEN = new RegExp(reEsc(PAGE_ONLY_SEEN));
const KEPT = new RegExp(reEsc(BROWSER_KEPT));

describe("tracker storage on a page that keeps the change only on screen, run", () => {
  it("baseline, no tracker: PASS, labelled seen in this session", async () => {
    const r = await go("list/plain");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(JSON.stringify(r.result), SEEN, dump(r));
  });

  it("only tracker cookies and keys changed: PASS, labelled seen in this session (not kept)", async () => {
    const r = await go("list/mem");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.match(JSON.stringify(r.result), SEEN, dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT, dump(r));
  });

  it("TRAP the app writes its own local-storage key and draws nothing from it on reload: NOT SURE", async () => {
    const r = await go("list/own");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result), SEEN, dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT, dump(r));
  });

  it("TRAP the app writes its own cookie and draws nothing from it on reload: NOT SURE", async () => {
    const r = await go("list/cookie");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result), SEEN, dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT, dump(r));
  });

  it("TRAP the app writes its own session-storage key and draws nothing from it on reload: NOT SURE", async () => {
    const r = await go("list/session");
    assert.equal(r.result.verdict, "not_sure", dump(r));
    assert.doesNotMatch(JSON.stringify(r.result), SEEN, dump(r));
    assert.doesNotMatch(JSON.stringify(r.result.steps), KEPT, dump(r));
  });

  it("the app really keeps the rows in local storage, with trackers too: PASS, labelled kept in this browser", async () => {
    const r = await go("list/local");
    assert.equal(r.result.verdict, "pass", dump(r));
    assert.equal(r.result.proof?.status, "held", dump(r));
    assert.match(r.result.steps.at(-1)!.reason ?? "", KEPT, dump(r));
  });
});
