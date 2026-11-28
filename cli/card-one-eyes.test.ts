// One set of eyes for the goal card's end check: outcome.ts reads names, states, the current control and the place
// from the same accessibility tree the actor and the judges read (treeread.ts), and keeps its own DOM reading as a
// second opinion and for what the tree can't see. Polarity (bothEyes / eitherEyes):
// - an outcome is HELD only when both readings hold it;
// - it is NOT HELD when either reading says so;
// - a guard that lowers a verdict on finding the outcome (held on the start page) fires on either reading;
// - a failed or empty snapshot measures nothing as held (unmeasured), and never silences a guard.
// TRAPs (each must not be held): a native select read by its joined text; Option 1 chosen for "Option 2 is
// selected"; a tab marked current by a class only; a tab not selected; a page in another language whose heading
// reads as another item with no measured evidence of the place, or evidence only one reading has; an aria-hidden
// visible badge already there on the start page; an empty snapshot.
//   node --test cli/card-one-eyes.test.ts
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import type { GoalCard, GoalOutcome } from "../packages/scanner/src/tester/goalspec.ts";
import { bothEyes, cardGate, eitherEyes, type GateInput, otherItem, OutcomeWatch, outcomeState, type PageFacts, readCardFacts, translatedOnly, translatedOther, withTree } from "../packages/scanner/src/tester/outcome.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { parseTree, shownLines, unshownLines } from "../packages/scanner/src/tester/treeread.ts";

const card = (goal: string, outcome: GoalOutcome, over: Partial<GoalCard> = {}): GoalCard => ({ version: 1, goal, host: "127.0.0.1", actions: [], effect: "look", outcomes: [outcome], tokens: [], ...over }) as GoalCard;
const gate = (c: GoalCard, end: PageFacts | undefined, start: PageFacts | undefined, over: Partial<GateInput> = {}) =>
  cardGate({ card: c, end, start, beforeLast: start, actionsDone: 1, write: false, keptProof: false, downloaded: false, ...over });
const dom = (c: GoalCard, f: PageFacts | undefined) => outcomeState(c.outcomes[0]!, f?.outcomes[0], c);
const pick = (s: { held?: boolean; measured?: boolean }) => ({ held: s.held, measured: s.measured });

describe("the tree, parsed (pure)", () => {
  it("an empty or element-less snapshot is no reading, never an empty page", () => {
    assert.equal(parseTree("").ok, false);
    assert.match(parseTree("").why ?? "", /failed or was empty/);
    assert.equal(parseTree("- text: hello\n").ok, false);
    assert.equal(parseTree('- main [ref=e1]:\n  - heading "Hi" [level=1] [ref=e2]\n').ok, true);
  });

  it("a native select: its chosen option only is page text; the others are what it holds, not what it shows", () => {
    const t = parseTree(['- main [ref=e1]:', '  - combobox [ref=e2]:', '    - option "Please select" [disabled]', '    - option "Option 1"', '    - option "Option 2" [selected]'].join("\n"));
    const box = t.nodes.find((n) => n.role === "combobox")!;
    assert.deepEqual(box.chosen, ["Option 2"]);
    assert.deepEqual(shownLines(t.nodes, [0]), ["Option 2"]);
    assert.deepEqual(unshownLines(t.nodes, [0]).sort(), ["Option 1", "Please select"]);
    assert.equal(t.nodes.find((n) => n.name === "Please select")!.states.disabled, true);
  });

  it("states: what the tree writes, and what it can't say left unsaid", () => {
    const t = parseTree(['- tablist [ref=e1]:', '  - tab "Billing" [selected] [ref=e2]', '  - tab "Profile" [ref=e3]', '- checkbox "Mail" [ref=e4]', '- checkbox "All" [checked=mixed] [ref=e5]', '- button "Menu" [ref=e6]', '- button "More" [expanded] [ref=e7]'].join("\n"));
    const by = (name: string) => t.nodes.find((n) => n.name === name)!.states;
    assert.equal(by("Billing").selected, true);
    assert.equal(by("Profile").selected, false);
    assert.equal(by("Mail").checked, false);
    assert.equal(by("All").checked, "mixed");
    // A button with no [expanded] says nothing of being collapsed.
    assert.equal(by("Menu").expanded, undefined);
    assert.equal(by("More").expanded, true);
    assert.deepEqual(t.place.current.map((c) => c.name), ["Billing"]);
  });

  it("the main heading: level 1 in main first; a level-1 heading in a nav never is", () => {
    const t = parseTree(['- navigation [ref=e1]:', '  - heading "Site menu" [level=1] [ref=e2]', '- main [ref=e3]:', '  - heading "Blue mug" [level=1] [ref=e4]'].join("\n"));
    assert.equal(t.place.mainHeading?.name, "Blue mug");
    assert.equal(t.place.headings.find((h) => h.name === "Site menu")!.side, true);
  });
});

describe("a heading that labels the side region next to it (pure)", () => {
  const pg = { title: "Shop", lang: "en", sites: [], siteWords: [], address: "", path: "", current: [] };
  const treeOf = (yaml: string, arg: Record<string, unknown>, title = "Shop") => withTree({ outcomes: [{ scope: "none" }], page: { ...pg, title } }, yaml, [arg as never], true).tree!.outcomes[0]!;
  const head = (yaml: string, name: string) => {
    const t = parseTree(yaml);
    const h = t.place.headings.find((x) => x.name === name)!;
    return { t, h: h as typeof h & { label?: boolean }, node: t.nodes[h.i]! as (typeof t.nodes)[number] & { labels?: number } };
  };
  const GITHUB = ["- main:", "  - generic:", '    - heading "Repository navigation" [level=2]', '    - navigation "Repository":', "      - list:", '  - heading "Latest commit" [level=2]'].join("\n");

  it("A1: GitHub's hidden nav label is a label, not the page's item; the next heading is", () => {
    const { t, h, node } = head(GITHUB, "Repository navigation");
    assert.equal(h.label, true);
    assert.equal(t.nodes[node.labels!]!.role, "navigation");
    const f = treeOf(GITHUB, { kind: "value", target: "license", place: "repository page" });
    assert.equal(f.place!.found, false);
    assert.equal(f.place!.item, "Latest commit");
    assert.equal(otherItem("repository page", f.place!), undefined);
  });

  it("A2: a heading with a region word right before a side region labels it (a text line between is skipped)", () => {
    for (const [yaml, name] of [
      [['- main:', '  - heading "Repository files navigation" [level=2]', '  - navigation "Repository files":', '    - link "README"'].join("\n"), "Repository files navigation"],
      [['- main:', '  - heading "Main sidebar" [level=2]', '  - navigation:', '    - link "Home"'].join("\n"), "Main sidebar"],
      [['- main:', '  - heading "Site navigation"', '  - text: Skip', '  - navigation:', '    - link "Home"'].join("\n"), "Site navigation"],
    ] as const) {
      const { t, h, node } = head(yaml, name);
      assert.equal(h.label, true, name);
      assert.equal(t.nodes[node.labels!]!.role, "navigation", name);
    }
  });

  it("A3: never a label: an item's own title before its section nav, an h1, no side region next, no region word, nothing next", () => {
    for (const [yaml, name] of [
      [['- main:', '  - heading "Red mug" [level=2]', '  - navigation "Red mug sections":', '    - link "Overview"'].join("\n"), "Red mug"],
      [['- main:', '  - heading "Blue mug" [level=1]', '  - navigation "Product sections":', '    - link "Overview"'].join("\n"), "Blue mug"],
      [['- main:', '  - heading "Site navigation" [level=1]', '  - navigation:', '    - link "Home"'].join("\n"), "Site navigation"],
      [['- main:', '  - heading "Our menu" [level=2]', '  - list:', '    - listitem: Soup'].join("\n"), "Our menu"],
      // "menu" is an item's own noun too (a restaurant's menu): never a region word, even right before a nav.
      [['- main:', '  - heading "Dinner menu" [level=2]', '  - navigation "Dinner sections":', '    - link "Starters"'].join("\n"), "Dinner menu"],
      [['- main:', '  - heading "Main menu" [level=2]', '  - navigation:', '    - link "Home"'].join("\n"), "Main menu"],
      [['- main:', '  - heading "Navigation API" [level=2]', '  - paragraph: The API.'].join("\n"), "Navigation API"],
      [['- main:', '  - generic:', '    - heading "Settings navigation"', '  - paragraph: Text'].join("\n"), "Settings navigation"],
    ] as const) {
      const { h, node } = head(yaml, name);
      assert.notEqual(h.label, true, name);
      assert.equal(node.labels, undefined, name);
    }
    // The R1 attack: the item's title before a nav named after it stays the item (a contrary for "Blue mug").
    const red = ['- main:', '  - heading "Red mug" [level=2]', '  - navigation "Red mug sections":', '    - link "Overview"', '  - paragraph: £20'].join("\n");
    const f = treeOf(red, { kind: "text", target: "£20", place: "Blue mug" }, "Acme");
    assert.equal(f.place!.item, "Red mug");
    assert.equal(otherItem("Blue mug", f.place!), "Red mug");
  });

  it("A4: a heading inside a navigation is still side", () => {
    const { h } = head(['- main:', '  - navigation:', '    - heading "Docs navigation" [level=2]', '    - link "Intro"'].join("\n"), "Docs navigation");
    assert.equal(h.side, true);
  });
});

describe("a heading in the page's banner never finds the place (pure)", () => {
  const pg = { title: "Shop", lang: "en", sites: [], siteWords: [], address: "", path: "", current: [] };
  const treeOf = (yaml: string, arg: Record<string, unknown>, title = "Shop", sites: string[] = []) => withTree({ outcomes: [{ scope: "none" }], page: { ...pg, title, sites } }, yaml, [arg as never], true).tree!.outcomes[0]!;
  const P = card('Open the Blue mug and check "£20" shows', { kind: "text", target: "£20", place: "Blue mug" } as GoalOutcome, { tokens: ["£20"] });

  it("E1-a: a banner h1 naming the place, the main naming another item: not found, the other item contrary", () => {
    const yaml = ['- banner:', '  - heading "Blue mug" [level=1]', '- main:', '  - heading "Red mug" [level=2]', '  - paragraph: £20'].join("\n");
    const f = treeOf(yaml, { kind: "text", target: "£20", place: "Blue mug" });
    assert.equal(f.place!.found, false);
    assert.equal(otherItem("Blue mug", f.place!), "Red mug");
    assert.equal(outcomeState(P.outcomes[0]!, { scope: "none", ...f }, P).held, false);
  });

  it("E1-b: a site-name banner h1 and the item's own h1 in main: found", () => {
    const yaml = ['- banner:', '  - heading "Acme" [level=1]', '- main:', '  - heading "Blue mug" [level=1]', '  - paragraph: £20'].join("\n");
    assert.equal(treeOf(yaml, { kind: "text", target: "£20", place: "Blue mug" }).place!.found, true);
  });

  it("E1-d: a banner h1 naming another item (a compound) still lowers", () => {
    const yaml = ['- banner:', '  - heading "Blue mug sale" [level=1]', '- main:', '  - paragraph: £20'].join("\n");
    const f = treeOf(yaml, { kind: "text", target: "£20", place: "Blue mug" });
    assert.equal(f.place!.found, false);
    assert.equal(outcomeState(P.outcomes[0]!, { scope: "none", ...f }, P).held, false);
  });

  it("E1-e: a reach-only split stands on a banner h1 only when it is the page's only h1 and nothing names another item", () => {
    const h = '  - heading "Download the latest version" [level=1]';
    const at = (lines: string[]) => withTree({ outcomes: [{ scope: "none" }], page: { ...pg, title: "Download Snake | Snake.test", sites: ["snake.test"], siteWords: ["snake"] } }, lines.join("\n"), [{ kind: "reach", target: "latest Snake download" } as never], true).tree!.outcomes[0]!.reach!;
    assert.equal(at(['- main:', h, '  - paragraph: Files']).split, true);
    // The page's only h1, in its page-title banner, a main item heading sharing only the site's word (a Snake.test
    // downloads page): the same split as in main, held unmeasured for a reach-only goal.
    const lone = at(['- banner:', h, '- main:', '  - heading "Active Snake releases" [level=2]', '  - paragraph: Files']);
    assert.equal(lone.split, true);
    const R = card("Make sure a visitor can get to the latest Snake download", { kind: "reach", target: "latest Snake download" } as GoalOutcome);
    assert.deepEqual(pick(outcomeState(R.outcomes[0]!, { scope: "none", reach: lone }, R, { reachOnly: true })), { held: true, measured: false });
    // Never when an h1 outside the banner reads the page (it decides), when the main item heading names another
    // item, or when the banner holds a second h1.
    assert.notEqual(at(['- banner:', h, '- main:', '  - heading "Download the latest Lizard" [level=1]', '  - paragraph: Files']).split, true);
    assert.notEqual(at(['- banner:', h, '- main:', '  - heading "Lizard download" [level=2]', '  - paragraph: Files']).split, true);
    assert.notEqual(at(['- banner:', h, '  - heading "Download the latest Lizard" [level=1]', '- main:', '  - paragraph: Files']).split, true);
  });
});

describe("both readings, joined by polarity (pure)", () => {
  const C = card('Press Add and check "In cart" shows', { kind: "text", target: "In cart" } as GoalOutcome, { actions: ["press Add"], effect: "write", tokens: ["In cart"] });
  const facts = (domShows: boolean, tree: Partial<{ ok: boolean; shows: boolean }> | undefined): PageFacts => ({
    outcomes: [{ scope: "none", shows: domShows, exactShown: [domShows] }],
    ...(tree ? { tree: { ok: tree.ok ?? true, ...(tree.ok === false ? { why: "the accessibility snapshot failed or was empty" } : {}), outcomes: tree.ok === false ? [] : [{ ...(tree.shows === undefined ? {} : { shows: tree.shows, exactShown: [tree.shows] }) }] } } : {}),
  });
  const o = C.outcomes[0]!;

  it("held needs both; not held needs either; a tree that can't tell leaves the DOM's word", () => {
    assert.equal(bothEyes(o, facts(true, { shows: true }), 0, C).held, true);
    assert.equal(bothEyes(o, facts(true, { shows: false }), 0, C).held, false);
    assert.equal(bothEyes(o, facts(false, { shows: true }), 0, C).held, false);
    assert.equal(bothEyes(o, facts(true, {}), 0, C).held, true);
    // No tree at all (facts built by hand): the DOM's alone, as before.
    assert.equal(bothEyes(o, facts(true, undefined), 0, C).held, true);
  });

  it("TRAP: a failed snapshot never holds, and never hides contrary DOM evidence", () => {
    const s = bothEyes(o, facts(true, { ok: false }), 0, C);
    assert.equal(s.held, undefined);
    assert.match(s.why, /couldn't be read/);
    assert.equal(bothEyes(o, facts(false, { ok: false }), 0, C).held, false);
  });

  it("TRAP: the start-page guard fires on either reading (each alone already held there)", () => {
    const end = facts(true, { shows: true });
    for (const start of [facts(true, { shows: false }), facts(false, { shows: true }), facts(true, { ok: false })]) {
      assert.ok(eitherEyes(o, start, 0, C).some((s) => s.held === true));
      assert.equal(gate(C, end, start).status, "not_held");
    }
    // Neither reading held it at the start: the run made it, measured.
    const g = gate(C, end, facts(false, { shows: false }), { keptProof: true });
    assert.equal(g.status, "held");
  });
});

// ---- On local pages.
const dropdown = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Dropdown</title></head><body>
<main><h3>Dropdown List</h3>
<select id="dropdown"><option value="" disabled selected>Please select an option</option>
<option value="1">Option 1</option><option value="2">Option 2</option></select></main></body></html>`;

/** Tabs: clicking one selects it (aria-selected) and shows its panel. `classOnly`: no aria-selected at all, the current tab marked by a class. */
const tabsPage = (selected: string, o: { h1?: string; classOnly?: boolean; title?: string } = {}) => {
  const tab = (name: string, id: string) =>
    `<button role="tab" id="t-${id}" aria-controls="p-${id}"${o.classOnly ? (name === selected ? ' class="active"' : "") : ` aria-selected="${name === selected}"`}>${name}</button>`;
  const panel = (name: string, id: string) => `<div role="tabpanel" id="p-${id}" aria-labelledby="t-${id}"${name === selected ? "" : " hidden"}>${name} details</div>`;
  const names = [["Billing", "b"], ["Profile", "p"], ["England and Wales", "e"]] as const;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${o.title ?? "Account"}</title></head><body>
<main><h1>${o.h1 ?? "Settings"}</h1><div role="tablist">${names.map(([n, id]) => tab(n, id)).join("")}</div>${names.map(([n, id]) => panel(n, id)).join("")}</main>
<script>for (const b of document.querySelectorAll('[role=tab]')) b.onclick = () => { for (const x of document.querySelectorAll('[role=tab]')) { ${o.classOnly ? "x.className = x === b ? 'active' : '';" : "x.setAttribute('aria-selected', String(x === b));"} document.getElementById(x.getAttribute('aria-controls')).hidden = x !== b; } };</script></body></html>`;
};

let browser: Browser;
let server: Server;
let origin = "";
before(async () => {
  browser = await launch();
  server = createServer((q, res) => {
    const u = new URL(q.url ?? "/", "http://x");
    const lang = u.searchParams.get("lang") ?? "de";
    const h1 = u.searchParams.get("h1") ?? "Geschichte Berlins";
    const nav = u.searchParams.get("nav") === "current" ? `<nav><a href="#" aria-current="page">History of Berlin</a></nav>` : "";
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><title>${h1} – Wiki</title></head><body>${nav}<main><h1>${h1}</h1><p>Die Geschichte der Stadt.</p></main></body></html>`);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close().catch(() => {});
  await new Promise<void>((r) => server?.close(() => r()));
});

async function onPage<T>(fn: (page: Page) => Promise<T>): Promise<T> {
  const page = await browser.newPage();
  try {
    return await fn(page);
  } finally {
    await page.close();
  }
}

describe("a native select, read by both", () => {
  const C = card("Choose Option 2 in the dropdown and check Option 2 is selected", { kind: "state", target: "Option 2", value: "selected" } as GoalOutcome, { actions: ["choose Option 2 in the dropdown"], tokens: ["2"] });
  const read = (pick: string) =>
    onPage(async (page) => {
      await page.setContent(dropdown);
      const start = await readCardFacts(page, C);
      await page.selectOption("#dropdown", pick);
      return { start, end: await readCardFacts(page, C) };
    });

  it("Option 2 chosen: both readings say selected, and the gate holds, measured", async () => {
    const f = await read("2");
    assert.equal(f.end!.tree!.ok, true);
    assert.deepEqual(f.end!.tree!.outcomes[0]!.states, ["selected", "enabled"]);
    assert.deepEqual(f.end!.outcomes[0]!.states, ["selected", "enabled"]);
    const g = gate(C, f.end, f.start);
    assert.equal(g.status, "held");
    assert.equal(g.status === "held" && g.measured, true);
  });

  it("TRAP: Option 1 chosen: not held", async () => {
    const f = await read("1");
    assert.deepEqual(f.end!.tree!.outcomes[0]!.states, ["not selected", "enabled"]);
    assert.equal(bothEyes(C.outcomes[0]!, f.end, 0, C).held, false);
    assert.equal(gate(C, f.end, f.start).status, "not_held");
  });

  it('TRAP: "Option 1 shows" with Option 2 chosen: the DOM reads the select by its joined text and holds it; the tree says it only holds it, so not held', async () => {
    const T = card('Choose Option 2 and check "Option 1" shows', { kind: "text", target: "Option 1" } as GoalOutcome, { actions: ["choose Option 2"], tokens: ["Option 1"] });
    const end = await onPage(async (page) => {
      await page.setContent(dropdown);
      await page.selectOption("#dropdown", "2");
      return readCardFacts(page, T);
    });
    // Without the tree's reading this is a wrong hold.
    assert.equal(dom(T, end).held, true);
    assert.equal(end!.tree!.outcomes[0]!.shows, false);
    assert.equal(bothEyes(T.outcomes[0]!, end, 0, T).held, false);
    assert.notEqual(gate(T, end, undefined, { actionsDone: 0, beforeLast: undefined }).status, "held");
  });
});

describe("an ARIA tab, current or not", () => {
  const REACH = card("Open Billing in the account settings", { kind: "reach", target: "Billing" } as GoalOutcome, { actions: ["open Billing"] });
  const STATE = card("Click the Billing tab and check Billing is selected", { kind: "state", target: "Billing", value: "selected" } as GoalOutcome, { actions: ["click the Billing tab"] });
  const after = (c: GoalCard, html: string, click?: string) =>
    onPage(async (page) => {
      await page.setContent(html);
      const start = await readCardFacts(page, c);
      if (click) await page.click(`#t-${click}`);
      return { start, end: await readCardFacts(page, c) };
    });

  it("TRAP: the Billing tab selected in an in-page widget is no page reached: a reach is never held by a selected tab", async () => {
    const f = await after(REACH, tabsPage("Profile"), "b");
    assert.equal(f.end!.outcomes[0]!.reach!.found, false);
    assert.equal(f.end!.tree!.outcomes[0]!.reach!.found, false);
    assert.notEqual(gate(REACH, f.end, f.start).status, "held");
  });

  it("a place found only by its selected tab: held, never measured (a judge can't be stood in for)", async () => {
    const P = card("Open Billing and check Billing details show", { kind: "text", target: "Billing details", place: "Billing" } as GoalOutcome, { actions: ["open Billing"], tokens: [] });
    const f = await after(P, tabsPage("Profile"), "b");
    assert.equal(f.end!.outcomes[0]!.place!.tabOnly, true);
    assert.equal(f.end!.tree!.outcomes[0]!.place!.tabOnly, true);
    const g = gate(P, f.end, f.start);
    assert.equal(g.status, "held");
    assert.equal(g.status === "held" && g.measured, false);
  });

  it("TRAP: Profile still selected: Billing isn't reached", async () => {
    const f = await after(REACH, tabsPage("Profile"));
    assert.equal(f.end!.tree!.outcomes[0]!.reach!.found, false);
    assert.notEqual(gate(REACH, f.end, f.start).status, "held");
  });

  it("TRAP: Billing selected on the start page already: a look measures nothing, a goal that acts is not held", async () => {
    const f = await after(REACH, tabsPage("Billing"));
    const g = gate(REACH, f.end, f.start);
    assert.equal(g.status === "held" && g.measured, false);
    const acting = card("Open Billing and turn on invoices", { kind: "reach", target: "Billing" } as GoalOutcome, { actions: ["press Turn on invoices"], effect: "write" });
    const h = await after(acting, tabsPage("Billing"));
    assert.notEqual(gate(acting, h.end, h.start).status, "held");
  });

  it('state "Billing is selected": held when selected, not held when not', async () => {
    const on = await after(STATE, tabsPage("Profile"), "b");
    assert.equal(bothEyes(STATE.outcomes[0]!, on.end, 0, STATE).held, true);
    assert.equal(gate(STATE, on.end, on.start).status, "held");
    const off = await after(STATE, tabsPage("Profile"), "p");
    assert.equal(bothEyes(STATE.outcomes[0]!, off.end, 0, STATE).held, false);
    assert.equal(gate(STATE, off.end, off.start).status, "not_held");
  });

  it("TRAP: a tab marked current by a class only: the DOM finds the place by heading and tab; the tree sees no selected tab, so not held", async () => {
    const P = card("Open the England and Wales holidays and check Monday shows", { kind: "text", target: "details", place: "England and Wales holidays" } as GoalOutcome, { actions: ["open the England and Wales holidays"] });
    const f = await after(P, tabsPage("England and Wales", { classOnly: true, h1: "UK holidays", title: "UK holidays" }));
    // Without the tree's reading the place is found (a lone selected class), a wrong hold.
    assert.equal(f.end!.outcomes[0]!.place!.found, true);
    assert.equal(dom(P, f.end).held, true);
    assert.equal(f.end!.tree!.outcomes[0]!.place!.found, false);
    assert.notEqual(bothEyes(P.outcomes[0]!, f.end, 0, P).held, true);
    assert.notEqual(gate(P, f.end, undefined).status, "held");
  });
});

describe("a translated main heading", () => {
  const C = card("Open the History of Berlin page", { kind: "reach", target: "History of Berlin" } as GoalOutcome, { actions: ["open the History of Berlin page"] });
  const at = (path: string) =>
    onPage(async (page) => {
      await page.goto(`${origin}${path}`);
      return readCardFacts(page, C);
    });

  it("in German, its address naming the place: the heading that reads as another item is unmeasured, never contrary, never held", async () => {
    const end = await at("/wiki/History_of_Berlin?lang=de");
    assert.equal(end!.outcomes[0]!.reach!.foreign, true);
    assert.equal(end!.tree!.outcomes[0]!.reach!.foreign, true);
    const g = gate(C, end, undefined);
    assert.equal(g.status, "unmeasured");
  });

  it("TRAP: the same page in English is plainly another item: not held", async () => {
    const end = await at("/wiki/History_of_Berlin?lang=en&h1=Berlin%20Marathon");
    assert.equal(gate(C, end, undefined).status, "not_held");
  });

  it("TRAP: in German with no measured evidence of the place (another address): not held", async () => {
    const end = await at("/wiki/Berlin-Marathon?lang=de&h1=Berlin-Marathon");
    assert.equal(dom(C, end).held, false);
    assert.equal(gate(C, end, undefined).status, "not_held");
  });

  it("TRAP: a current control naming the place is no evidence of a translation (only the address's path is): not held", async () => {
    const end = await at("/wiki/Seite?lang=de&nav=current");
    assert.equal(dom(C, end).held, false);
    assert.equal(gate(C, end, undefined).status, "not_held");
  });

  it("TRAP: the address's query names the place, its path doesn't: never evidence, not held", async () => {
    const end = await at("/wiki/Seite?lang=de&h1=Geschichte%20Berlins&from=History%20of%20Berlin");
    assert.equal(dom(C, end).held, false);
    assert.equal(gate(C, end, undefined).status, "not_held");
  });

  it("TRAP: a compound heading (the place's words and more) on a page in another language is another item, its slug holding the place: not held", async () => {
    const G = card("Open the Galaxy S24 page", { kind: "reach", target: "Galaxy S24" } as GoalOutcome, { actions: ["open the Galaxy S24 page"] });
    const end = await onPage(async (page) => {
      await page.goto(`${origin}/de/smartphones/galaxy-s24-ultra/?lang=de&h1=Galaxy%20S24%20Ultra`);
      return readCardFacts(page, G);
    });
    assert.equal(dom(G, end).held, false);
    assert.equal(bothEyes(G.outcomes[0]!, end, 0, G).held, false);
    assert.equal(gate(G, end, undefined).status, "not_held");
  });

  it("the translation rule, pure: a sibling only, the path holding every place word and none of the heading's own", () => {
    const fact = (heading: string, path: string) => ({ found: false, heading, title: heading, h1s: [heading], foreign: true as const, path });
    assert.equal(translatedOther("History of Berlin", "Geschichte Berlins", fact("Geschichte Berlins", "History_of_Berlin")), true);
    assert.equal(translatedOther("Galaxy S24", "Galaxy S24 Ultra", fact("Galaxy S24 Ultra", "galaxy-s24-ultra")), false);
    assert.equal(translatedOther("Blue mug", "Red mug", fact("Red mug", "red-blue-mug")), false);
    assert.equal(translatedOther("History of Berlin", "Geschichte Berlins", { ...fact("Geschichte Berlins", "History_of_Berlin"), foreign: undefined }), false);
    const R = card("Open the Blue mug page", { kind: "reach", target: "Blue mug" } as GoalOutcome);
    assert.equal(outcomeState(R.outcomes[0]!, { scope: "none", reach: fact("Red mug", "red-blue-mug") }, R).held, false);
    assert.equal(outcomeState(R.outcomes[0]!, { scope: "none", reach: fact("Blue mug descaler", "blue-mug") }, R).held, false);
  });

  it("TRAP: a translated page alone never lets an AI judge's verdict stand", async () => {
    const end = await at("/wiki/History_of_Berlin?lang=de");
    const g = gate(C, end, undefined);
    assert.equal(g.status === "unmeasured" && g.foreign, true);
    assert.match(translatedOnly(g, true) ?? "", /only an AI judge's word passes this/);
    // A step measured by code (no judge): the steps' checks decide, as for any unmeasured card.
    assert.equal(translatedOnly(g, false), undefined);
    assert.equal(translatedOnly({ status: "unmeasured", why: "x" }, true), undefined);
  });
});

describe("an aria-hidden badge a person sees", () => {
  const C = card('Press Add to cart and check "In cart" shows', { kind: "text", target: "In cart" } as GoalOutcome, { actions: ["press Add to cart"], effect: "write", tokens: ["In cart"] });
  const shop = (badge: string) => `<!doctype html><html lang="en"><head><title>Mug</title></head><body><main><h1>Blue mug</h1>${badge}<button>Add to cart</button><p id="msg"></p></main></body></html>`;

  it("TRAP: already shown on the start page, aria-hidden and glued to the button: the tree sees it there, so the run made nothing", async () => {
    const f = await onPage(async (page) => {
      await page.setContent(shop(`<span class="badge" aria-hidden="true">In cart</span>`));
      const start = await readCardFacts(page, C);
      await page.evaluate(() => (document.getElementById("msg")!.textContent = "In cart"));
      return { start, end: await readCardFacts(page, C) };
    });
    // Playwright 1.61's ai snapshot keeps aria-hidden text a person sees; the DOM's innerText runs the badge into
    // the button ("In cartAdd to cart"), so its whole-word match misses it.
    const [byDom, byTree] = eitherEyes(C.outcomes[0]!, f.start, 0, C);
    assert.equal(byDom!.held, false);
    assert.equal(byTree!.held, true);
    assert.equal(gate(C, f.end, f.start, { keptProof: true }).status, "not_held");
    // Without the tree's reading the start-page guard is silent: a wrong hold.
    const noTree = (x: PageFacts | undefined) => (x ? { outcomes: x.outcomes } : x);
    assert.equal(gate(C, noTree(f.end), noTree(f.start), { keptProof: true }).status, "held");
  });
});

describe("an empty snapshot", () => {
  const C = card("Choose Option 2 in the dropdown and check Option 2 is selected", { kind: "state", target: "Option 2", value: "selected" } as GoalOutcome, { actions: ["choose Option 2 in the dropdown"], tokens: ["2"] });

  it("TRAP: the DOM alone holds, but with no tree reading the end check is unmeasured, never held", async () => {
    const f = await onPage(async (page) => {
      await page.setContent(dropdown);
      const start = await readCardFacts(page, C);
      await page.selectOption("#dropdown", "2");
      return { start, end: await readCardFacts(page, C, { yaml: "" }) };
    });
    assert.equal(f.end!.tree!.ok, false);
    assert.equal(dom(C, f.end).held, true);
    assert.equal(gate(C, f.end, f.start).status, "unmeasured");
  });

  it("TRAP: an empty snapshot on the start page never silences the start-page guard", async () => {
    const A = card("Choose Option 2 and save", C.outcomes[0]!, { actions: ["choose Option 2", "press Save"], effect: "write", tokens: ["2"] });
    const f = await onPage(async (page) => {
      await page.setContent(dropdown);
      await page.selectOption("#dropdown", "2");
      const start = await readCardFacts(page, A, { yaml: "" });
      return { start, end: await readCardFacts(page, A) };
    });
    assert.equal(f.start!.tree!.ok, false);
    assert.equal(gate(A, f.end, f.start, { actionsDone: 2, keptProof: true }).status, "not_held");
  });
});

describe("a selected tab never outranks the item's own heading", () => {
  it("TRAP: a site-name h1, an h2 for another item and a selected tab named as the place: the item's heading decides, not held", async () => {
    const P = card('Open the Blue mug and check "In stock" shows', { kind: "text", target: "In stock", place: "Blue mug" } as GoalOutcome, { actions: ["open the Blue mug"], tokens: ["In stock"] });
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Acme</title></head><body><main><h1>Acme</h1><h2>Red mug</h2>
<div role="tablist"><button role="tab" id="t1" aria-controls="p1" aria-selected="true">Blue mug</button><button role="tab" id="t2" aria-controls="p2" aria-selected="false">Reviews</button></div>
<div role="tabpanel" id="p1" aria-labelledby="t1">In stock</div><div role="tabpanel" id="p2" aria-labelledby="t2" hidden>Great</div></main></body></html>`;
    const end = await onPage(async (page) => {
      await page.setContent(html);
      return readCardFacts(page, P);
    });
    assert.equal(end!.outcomes[0]!.place!.found, false);
    assert.equal(end!.tree!.outcomes[0]!.place!.found, false);
    assert.equal(dom(P, end).held, false);
    assert.equal(gate(P, end, undefined, { actionsDone: 0, beforeLast: undefined }).status, "not_held");
  });
});

describe("the tree's own rules, pure", () => {
  const pg = { title: "Shop", lang: "en", sites: [], siteWords: [], address: "", path: "", current: [] };
  const treeOf = (yaml: string, arg: Record<string, unknown>) => withTree({ outcomes: [{ scope: "none" }], page: pg }, yaml, [arg as never], true).tree!.outcomes[0]!;

  it("TRAP: a lone tab panel is no panel of a tab it isn't named after", () => {
    const yaml = ['- main [ref=e1]:', '  - heading "Settings" [level=1] [ref=e2]', '  - tablist [ref=e3]:', '    - tab "Billing" [selected] [ref=e4]', '  - tabpanel [ref=e5]: Profile details'].join("\n");
    assert.equal(treeOf(yaml, { kind: "text", target: "details", place: "Billing" }).place!.found, false);
    const named = yaml.replace('tabpanel [ref=e5]', 'tabpanel "Billing" [ref=e5]');
    assert.equal(treeOf(named, { kind: "text", target: "details", place: "Billing" }).place!.found, true);
  });

  it("a price the tree splits over lines, also held in a field: never vetoed by the tree (the DOM decides)", () => {
    const yaml = ['- main [ref=e1]:', '  - spinbutton "Amount" [ref=e2]: £20', '  - generic [ref=e3]:', '    - text: Total', '    - generic [ref=e4]: £', '    - generic [ref=e5]: "20"'].join("\n");
    const t = treeOf(yaml, { kind: "text", target: "£20", exact: ["(?<![\\p{L}\\p{N}.,])(?:£\\s?20(?:[.,]0{1,2})?|20(?:[.,]0{1,2})?\\s?£)(?![\\p{L}\\p{N}]|[.,]\\p{N})"] });
    assert.notEqual(t.shows, false);
    assert.notDeepEqual(t.exactShown, [false]);
    // Only in the field, nowhere on the page: the tree still says it doesn't show.
    const only = ['- main [ref=e1]:', '  - spinbutton "Amount" [ref=e2]: £20', '  - paragraph [ref=e3]: Total £35'].join("\n");
    assert.equal(treeOf(only, { kind: "text", target: "£20" }).shows, false);
  });

  it("TRAP: state controls by the exact name first: Email notifications never stands for Notifications", () => {
    const yaml = ['- main [ref=e1]:', '  - switch "Email notifications" [checked] [ref=e2]', '  - switch "Notifications" [ref=e3]'].join("\n");
    assert.deepEqual(treeOf(yaml, { kind: "state", target: "Notifications" }).states, ["unchecked", "enabled"]);
    // No exact one: any control naming it, as the DOM reads.
    const loose = ['- main [ref=e1]:', '  - switch "Email notifications" [checked] [ref=e2]'].join("\n");
    assert.deepEqual(treeOf(loose, { kind: "state", target: "Notifications" }).states, ["checked", "enabled"]);
    // So the start-page guard doesn't fire on the other control.
    const S = card("Turn on Notifications", { kind: "state", target: "Notifications", value: "on" } as GoalOutcome, { actions: ["turn on Notifications"], effect: "write" });
    const start: PageFacts = { outcomes: [{ scope: "none", states: ["unchecked", "enabled"] }], tree: { ok: true, outcomes: [treeOf(yaml, { kind: "state", target: "Notifications" })] } };
    assert.ok(eitherEyes(S.outcomes[0]!, start, 0, S).every((x) => x.held !== true));
  });

  it("TRAP: a section ends at the next heading as high, even inside a sibling container", () => {
    const yaml = ['- main [ref=e1]:', '  - generic [ref=e2]:', '    - heading "Syntax" [level=2] [ref=e3]', '    - paragraph [ref=e4]: foo(bar)', '  - generic [ref=e5]:', '    - heading "Examples" [level=2] [ref=e6]', '    - paragraph [ref=e7]: Deleted'].join("\n");
    assert.notEqual(treeOf(yaml, { kind: "text", target: "Deleted", scope: "Syntax section" }).shows, true);
    assert.equal(treeOf(yaml, { kind: "text", target: "foo(bar)", scope: "Syntax section" }).shows, true);
    assert.equal(treeOf(yaml, { kind: "text", target: "Deleted", scope: "Examples section" }).shows, true);
  });

  it("a scoped read on a big page stays fast (no quadratic walk)", () => {
    const lines = ['- main [ref=e1]:', '  - heading "Syntax" [level=2] [ref=e2]'];
    for (let i = 0; i < 30000; i++) lines.push(`  - paragraph [ref=e${i + 3}]: line ${i}`);
    const t0 = Date.now();
    assert.equal(treeOf(lines.join("\n"), { kind: "text", target: "line 29999", scope: "Syntax section" }).shows, true);
    assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0}ms`);
  });
});

describe("the page read once per moment", () => {
  const C = card('Press Add and check "In cart" shows', { kind: "text", target: "In cart" } as GoalOutcome, { actions: ["press Add"], effect: "write", tokens: ["In cart"] });
  const html = `<!doctype html><html lang="en"><head><title>Mug</title></head><body><main><h1>Blue mug</h1><button>Add</button><p id="msg"></p></main></body></html>`;

  it("the read after an action stands in for the next one's read while the page is the same; any change reads it again", async () => {
    await onPage(async (page) => {
      await page.setContent(html);
      let snaps = 0;
      const real = page.ariaSnapshot.bind(page);
      (page as unknown as { ariaSnapshot: typeof page.ariaSnapshot }).ariaSnapshot = (o) => {
        snaps++;
        return real(o);
      };
      const w = new OutcomeWatch(C);
      await w.atStart(page);
      const seen = await w.before(page);
      await w.did(seen, page);
      const n = snaps;
      const again = await w.before(page);
      assert.equal(snaps, n);
      assert.equal(w.reused, 1);
      assert.equal(again, w.afterLast);
      await w.did(again, page);
      // The page changes (a field's value, which the DOM doesn't write): read again.
      await page.evaluate(() => (document.getElementById("msg")!.textContent = "In cart"));
      const fresh = await w.before(page);
      assert.equal(snaps, n + 2);
      assert.notEqual(fresh, w.afterLast);
      assert.equal(fresh!.outcomes[0]!.shows, true);
    });
  });
});

describe("Playwright's ai snapshot, as treeread.ts assumes it", () => {
  it("writes no [current], and [expanded] / [pressed] only when true: an upgrade that changes this fails here", async () => {
    const yaml = await onPage(async (page) => {
      await page.setContent(`<!doctype html><html lang="en"><body><main><nav><a href="#" aria-current="page">Home</a></nav>
<button aria-expanded="false">Menu</button><button aria-expanded="true">More</button><button aria-pressed="false">Bold</button><button aria-pressed="true">Italic</button>
<div role="tablist"><button role="tab" aria-selected="false">One</button><button role="tab" aria-selected="true">Two</button></div><input type="checkbox" aria-label="Mail"></main></body></html>`);
      return page.ariaSnapshot({ mode: "ai" } as never);
    });
    const line = (name: string) => yaml.split("\n").find((l) => l.includes(`"${name}"`)) ?? "";
    assert.doesNotMatch(line("Home"), /\[current/);
    assert.doesNotMatch(line("Menu"), /\[expanded/);
    assert.match(line("More"), /\[expanded\]/);
    assert.doesNotMatch(line("Bold"), /\[pressed/);
    assert.match(line("Italic"), /\[pressed\]/);
    assert.doesNotMatch(line("One"), /\[selected/);
    assert.match(line("Two"), /\[selected\]/);
    assert.doesNotMatch(line("Mail"), /\[checked/);
  });
});

describe("region labels and banners, read in the page", () => {
  const read = (html: string, c: GoalCard) =>
    onPage(async (page) => {
      await page.setContent(html);
      return readCardFacts(page, c);
    });
  const LIC = card("Open the repository page and check its license is MIT", { kind: "value", target: "license", value: "MIT", place: "repository page" } as GoalOutcome, { tokens: ["MIT"] });

  it("A5: a GitHub-like page: the hidden nav label is no item, and the card isn't lowered by it", async () => {
    const html = `<!doctype html><html lang="en"><head><title>acme/widget: A widget</title></head><body><main><header><h2>Repository navigation</h2><nav aria-label="Repository"><ul><li><a href="#">Code</a></li></ul></nav></header><h2>Latest commit</h2><p>abc123</p><div><h2>About</h2><p>License: <a href="#">MIT license</a></p></div></main></body></html>`;
    const end = await read(html, LIC);
    assert.notEqual(end!.outcomes[0]!.place!.item, "Repository navigation");
    assert.notEqual(end!.tree!.outcomes[0]!.place!.item, "Repository navigation");
    assert.notEqual(gate(LIC, end, undefined, { actionsDone: 0, beforeLast: undefined }).status, "not_held");
  });

  it("A5: a heading a side region names by aria-labelledby is no item", async () => {
    const html = `<!doctype html><html lang="en"><head><title>Docs</title></head><body><main><h2 id="l">Docs list</h2><p>x</p><nav aria-labelledby="l"><a href="#">One</a></nav><h2>Intro</h2><p>Hello</p></main></body></html>`;
    const end = await read(html, LIC);
    assert.equal(end!.outcomes[0]!.place!.item, "Intro");
  });

  it("E1-c: an article's own header is no banner: its h1 finds the place", async () => {
    const P = card('Open the Blue mug and check "£20" shows', { kind: "text", target: "£20", place: "Blue mug" } as GoalOutcome, { tokens: ["£20"] });
    const end = await read(`<!doctype html><html lang="en"><head><title>Shop</title></head><body><article><header><h1>Blue mug</h1></header><p>£20</p></article></body></html>`, P);
    assert.equal(end!.outcomes[0]!.place!.found, true);
    assert.equal(end!.tree!.outcomes[0]!.place!.found, true);
  });
});
