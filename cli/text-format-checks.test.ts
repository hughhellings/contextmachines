// Checks that misjudged working flows: a word made bold measured in the
// editor's DOM (text_formatted), a Confirm check met by a tile named "Confirm ship" of another role,
// a one-word guessed status ("is in done" for "Design review is done"), a title guessed from a link's
// name ("Docs" for a link to /about), and a wizard whose review screen listed the values and whose last
// press said it finished, on a page that keeps nothing. Each with a trap that must not pass.
//   node --test cli/text-format-checks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { checkFrom } from "../packages/scanner/src/tester/cache.ts";
import { verify } from "../packages/scanner/src/tester/check.ts";
import { wizardDoneSeen, type PageOnlyFacts, type ProofAct, type Reading, type WriteProof } from "../packages/scanner/src/tester/proof.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { nearWording, oneWordStatus, runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

describe("a one-word guessed status (nearWording)", () => {
  const goal = "move the Design review card into the Done column";
  const before = "Board\nTodo\nDone column\nDesign review is in todo";
  it("'is in done' is met by the new line 'Design review is done'", () => {
    assert.equal(nearWording("is in done", goal, `${before.replace("Design review is in todo", "")}\nDesign review is done`, before), "Design review is done");
  });
  it("never by 'is not done', another card, or a line that was there before", () => {
    assert.equal(nearWording("is in done", goal, "Design review is not done", before), undefined);
    assert.equal(nearWording("is in done", goal, "Code review is done", before), undefined);
    assert.equal(nearWording("is in done", goal, "Done column", before), undefined);
    assert.equal(oneWordStatus(["is", "in", "done"], ["done"], goal), false);
  });
});

describe("checkFrom: text_formatted", () => {
  it("takes its format from format or name, and only a known one", () => {
    assert.deepEqual(checkFrom({ kind: "text_formatted", text: "approved", name: "Bold" }), { kind: "text_formatted", text: "approved", format: "bold" });
    assert.equal(checkFrom({ kind: "text_formatted", text: "approved", name: "sparkly" }), undefined);
  });
});

const page = (body: string) => `<!doctype html><title>T</title><style>.css-confirm::before{content:"Confirm ship"} .hint::before{content:"Press Ship it, then confirm"}</style>${body}`;
let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
const PAGES: Record<string, string> = {
  "/controls": `<!doctype html><title>Controls</title><h1>Controls</h1><a href="/about" aria-label="Documentation">Docs</a>`,
  "/about": `<!doctype html><title>About page</title><h1>About</h1><p>About this site.</p>`,
};
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(PAGES[req.url ?? ""] ?? "<!doctype html><title>x</title>");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const on = async <T>(html: string, f: (p: Page) => Promise<T>): Promise<T> => {
  const ctx = await browser.newContext();
  const p = await ctx.newPage();
  try {
    await p.setContent(html);
    return await f(p);
  } finally {
    await ctx.close();
  }
};
const bold = { kind: "text_formatted", text: "approved", format: "bold" } as const;

describe("text_formatted, measured in the editor's DOM", () => {
  it("holds when exactly the word is bold in the editor", async () => {
    assert.equal((await on(page(`<p>Make approved bold.</p><div contenteditable>release <b>approved</b></div>`), (p) => verify(p, bold, 0))).ok, true);
    assert.equal((await on(page(`<div contenteditable>release <span style="font-weight:700">approved</span></div>`), (p) => verify(p, bold, 0))).ok, true);
  });
  it("never when the whole text is bold, the word isn't, or only part of it is", async () => {
    assert.equal((await on(page(`<div contenteditable><b>release approved</b></div>`), (p) => verify(p, bold, 0))).ok, false);
    assert.equal((await on(page(`<div contenteditable>release approved</div>`), (p) => verify(p, bold, 0))).ok, false);
    assert.equal((await on(page(`<div contenteditable>release ap<b>proved</b></div>`), (p) => verify(p, bold, 0))).ok, false);
  });
  it("never on a heading that is bold by itself", async () => {
    assert.equal((await on(page(`<h2>Document approved</h2>`), (p) => verify(p, bold, 0))).ok, false);
  });
});

describe("element_visible: a control named in another role", () => {
  const confirm = { kind: "element_visible", role: "button", name: "Confirm" } as const;
  it("a plain tile drawn as 'Confirm ship' by CSS content meets a Confirm button check", async () => {
    assert.equal((await on(page(`<div class="css-confirm" style="padding:10px"></div>`), (p) => verify(p, confirm, 0))).ok, true);
    assert.equal((await on(page(`<ul><li role="menuitem">Confirm order</li></ul>`), (p) => verify(p, confirm, 0))).ok, true);
  });
  it("never a sentence that ends in it, a field's label, or a heading", async () => {
    assert.equal((await on(page(`<div class="hint"></div>`), (p) => verify(p, confirm, 0))).ok, false);
    assert.equal((await on(page(`<label>Confirm password <input type="password"></label>`), (p) => verify(p, confirm, 0))).ok, false);
    assert.equal((await on(page(`<h2>Confirm your order</h2>`), (p) => verify(p, confirm, 0))).ok, false);
  });
  it("a real Confirm button that is hidden stays not visible", async () => {
    assert.equal((await on(page(`<button hidden>Confirm</button><div class="css-confirm"></div>`), (p) => verify(p, confirm, 0))).ok, false);
  });
  it("only for control roles: a heading check isn't met by a tile", async () => {
    assert.equal((await on(page(`<div class="css-confirm"></div>`), (p) => verify(p, { kind: "element_visible", role: "heading", name: "Confirm" }, 0))).ok, false);
  });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

describe("a title guessed from a link's name, on a step on the way", () => {
  const GOAL = "open the Docs link, then go back to the controls page";
  const run = async (back: boolean) => {
    const PLAN: PlannedStep[] = [
      { title: "Open the Docs link", intent: 'Click the "Docs" link (named "Documentation").', check: { kind: "title_contains", text: "Docs" } },
      { title: "Go back to Controls", intent: "Use the browser's back navigation to return to the Controls page.", check: { kind: "url_contains", text: "/controls" } },
    ];
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "link", "Documentation") }),
      () => ({ type: "done" }) as Action,
      () => (back ? { type: "back" } : { type: "done" }) as Action,
      () => ({ type: "done" }) as Action,
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return moves.shift()!(i); } };
    const d = mkdtempSync(join(tmpdir(), "cm-text-format-"));
    dirs.push(d);
    return (await runTest({ goal: GOAL, url: `${origin}/controls`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
  };
  it("the link's page changing passes the guessed title as weak; the last step decides", async () => {
    const r = await run(true);
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.weak ?? "", /page titled with "Docs"/);
    assert.equal(r.steps[1]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
  });
  it("trap: never going back is no pass", async () => {
    const r = await run(false);
    assert.notEqual(r.verdict, "pass", JSON.stringify(r.steps, null, 1));
  });
});

describe("wizardDoneSeen: a review screen, then a finish line, on a page that keeps nothing", () => {
  const facts = (lines: string[]): PageOnlyFacts => ({ writes: 0, navs: 0, talks: [], sockets: [], storageChanged: false, endSaid: lines.join(" "), files: [], lines });
  const proof: WriteProof = { status: "failed", kind: "persists", why: "not kept", pageOnly: {} } as WriteProof;
  const plan = { kind: "persists" as const, values: ["Krucza 12", "Warsaw"], since: 1, from: "typed" as const };
  const acts: ProofAct[] = [{ seq: 1, type: "fill", value: "Krucza 12" }, { seq: 2, type: "fill", value: "Warsaw" }, { seq: 3, type: "click", role: "item", name: "Next" }, { seq: 4, type: "click", role: "item", name: "Finish" }];
  const readings: Reading[] = [
    { seq: 1, url: "/w", text: "", said: "step 2 of 5 street city" },
    { seq: 3, url: "/w", text: "", said: "step 2 of 5" },
    { seq: 4, url: "/w", text: "", said: "review maria novak krucza 12, 00-585 warsaw, poland finish" },
  ];
  it("passes on the review's values and the new 'Onboarding complete' line", () => {
    assert.match(wizardDoneSeen(proof, { plan, facts: facts(["onboarding complete", "welcome aboard, maria novak"]), readings, acts }) ?? "", /onboarding complete/);
  });
  it("traps: a failure line, no finish line, a review missing a value, a page that sent a write", () => {
    assert.equal(wizardDoneSeen(proof, { plan, facts: facts(["onboarding complete", "payment failed"]), readings, acts }), undefined);
    assert.equal(wizardDoneSeen(proof, { plan, facts: facts(["welcome aboard, maria novak"]), readings, acts }), undefined);
    assert.equal(wizardDoneSeen(proof, { plan, facts: facts(["onboarding complete"]), readings: readings.map((r) => (r.seq === 4 ? { ...r, said: "review krucza 12" } : r)), acts }), undefined);
    assert.equal(wizardDoneSeen(proof, { plan, facts: { ...facts(["onboarding complete"]), writes: 1 }, readings, acts }), undefined);
    assert.equal(wizardDoneSeen({ ...proof, status: "held" } as WriteProof, { plan, facts: facts(["onboarding complete"]), readings, acts }), undefined);
  });
});

describe("a step on the way checked by the words it typed itself", () => {
  it("passes weak (the words are in its editor), and the last step's measured format check decides", async () => {
    PAGES["/editor"] = `<!doctype html><title>Editor</title><h1>Editor</h1><p>Type the text, then make approved bold.</p><div contenteditable aria-label="Editor" role="textbox" style="min-height:40px;border:1px solid #999"></div><button>B</button>`;
    const PLAN: PlannedStep[] = [
      { title: "Type the release text", intent: 'Click into the editor and type "release approved".', check: { kind: "text_visible", text: "release approved" } },
      { title: "Bold approved", intent: 'Make exactly the word "approved" bold.', check: { kind: "text_formatted", text: "approved", format: "bold" } },
    ];
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "textbox", "Editor") }),
      () => ({ type: "type", value: "release approved" }) as Action,
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); } };
    const d = mkdtempSync(join(tmpdir(), "cm-text-format-"));
    dirs.push(d);
    const r = (await runTest({ goal: 'type "release approved" into the editor and make exactly the word approved bold', url: `${origin}/editor`, dir: d, browser, brain, checkWaitMs: 800, noMedia: true, noReloadCheck: true, on: () => {} })).result;
    assert.equal(r.steps[0]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.match(r.steps[0]!.weak ?? "", /typed itself/);
    // Trap: nothing was made bold, so the run never passes.
    assert.notEqual(r.steps[1]!.verdict, "passed", JSON.stringify(r.steps, null, 1));
    assert.notEqual(r.verdict, "pass");
  });
});
