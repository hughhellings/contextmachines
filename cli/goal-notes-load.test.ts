// Goals that aren't goals, notes scoped to one site, sites that didn't load, and link-only steps, each with its trap:
//   1. a goal that isn't one ("your sentence here", "test", "asdf") is refused before planning, with
//      examples, and the planner never takes what to test from the notes;
//   2. notes belong to one site: context.md is the project's saved address's, sites/<host>/context.md
//      each other site's, and "## <host>" sections only that host's;
//   3. a site that didn't load in the test browser (a closed connection, an address that doesn't exist,
//      a redirect to the browser's error page) ends as couldn't-run, never NOT SURE, and the notes nudge
//      only shows when a rule of the site plausibly stopped the run;
//   4. a step that only goes to another page, whose check is already on the start page ("Travel" in the
//      menu), is checked by the address its link opens.
//   node --test cli/goal-notes-load.test.ts
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { exampleGoals, navChecksOffStart, navigationStep, planOffGoal, testableFrom, vagueGoal } from "../packages/scanner/src/tester/goalcheck.ts";
import { fenceNotes } from "../packages/scanner/src/tester/notes.ts";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { didntLoad, loadReason, openError, PAGE_DIDNT_LOAD, planChecked, runTest } from "../packages/scanner/src/tester/run.ts";
import { CouldNotRun, type PlannedStep, type TesterBrain } from "../packages/scanner/src/tester/types.ts";
import type { Ai } from "./ai.ts";
import { hostNotesPathFor, notesForSite, notesNudge, notesPathForSite, notesSections, notesTextFor, siteNotesFor, writeContextFile, writeHostNotes } from "./knowledge.ts";
import { couldNotHint, notAGoal, PLAN_SYSTEM } from "./test-command.ts";

const cli = fileURLToPath(new URL("./contextmachines.ts", import.meta.url));
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-gnl-"));
  dirs.push(d);
  return d;
};
const plainEnv = (more: Record<string, string> = {}) => {
  const { NO_COLOR: _n, FORCE_COLOR: _f, CI: _c, ANTHROPIC_API_KEY: _a, OPENAI_API_KEY: _o, OPENAI_BASE_URL: _b, ...env } = process.env;
  return { ...env, NO_COLOR: "1", ...more };
};
const cliRun = (cwd: string, args: string[], env = plainEnv()) => {
  const r = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8", input: "", env, timeout: 90_000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
};
/** The command line run alongside this test's own server (spawnSync would stop the server answering). */
const cliRunAsync = (cwd: string, args: string[], env = plainEnv()) => new Promise<{ code: number | null; out: string; err: string }>((done) => {
  const child = spawn(process.execPath, [cli, ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (b) => (out += b));
  child.stderr.on("data", (b) => (err += b));
  child.on("close", (code) => done({ code, out, err }));
});
const step = (title: string, check: PlannedStep["check"], intent = title): PlannedStep => ({ title, intent, check });

let browser: Browser;
let server: Server;
let base = "";
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    // A connection closed with no answer at all.
    if (url.pathname === "/close") return void req.socket.destroy();
    // A start page that answers, then sends the browser on to an address that doesn't load.
    if (url.pathname === "/late") return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Hi</title><p>Hi</p><script>setTimeout(()=>location.href="/close",100)</script>`);
    if (url.pathname === "/") return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Books</title><nav><a href="/catalogue/category/books/travel_2/index.html">Travel</a> <a href="/catalogue/category/books/mystery_3/index.html">Mystery</a> <a href="/a">Poetry</a> <a href="/b">Poetry</a></nav><h1>All products</h1>`);
    if (url.pathname.includes("travel_2")) return void res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Travel | Books</title><nav><a href="/catalogue/category/books/travel_2/index.html">Travel</a></nav><h1>Travel</h1>`);
    res.writeHead(404).end("not found");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((done) => server.close(() => done()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------
describe("1. a goal that isn't one is refused before planning", () => {
  it("placeholders, single filler words, keyboard tries and lorem ipsum are vague", () => {
    for (const g of ["your sentence here", "Your goal here", "<goal>", "[describe the test]", "goal goes here", "test", "Testing", "asdf", "asdf qwerty", "lorem ipsum dolor sit amet", "hello world", "Hello World!", "something", "xxxx", "do it", "  ", "ok", "n/a"]) {
      assert.equal(vagueGoal(g).verdict, "vague", g);
    }
  });
  it("real goals, short ones too, are never refused by the local rule", () => {
    for (const g of ["Open the Travel category", "Add an expense", "Sign up", "Log in", "Search for shoes and check the results mention shoes", "Request a vet appointment for a test pet", "Add a record", "Finish checkout", "look at the cart", "the basket total is $42.00", "check the Contact page shows an email address", "Book a table for two on Friday", "Make a new request", "Download the report", "Show the list view"]) {
      assert.equal(vagueGoal(g).verdict, "ok", g);
    }
  });
  it("an action with nothing to act on is borderline: one short AI ask, never refused by rule alone", () => {
    for (const g of ["search", "Open the page", "check the page loads", "Login"]) assert.equal(vagueGoal(g).verdict, "borderline", g);
  });
  it("the AI's answer refuses only on a plain no; anything unreadable lets the goal stand", async () => {
    assert.deepEqual(testableFrom('{"testable": false, "why": "a topic, nothing to do"}'), { testable: false, why: "a topic, nothing to do" });
    assert.deepEqual(testableFrom('{"testable": true, "why": "fine"}'), { testable: true });
    assert.deepEqual(testableFrom("not json"), { testable: true });
    const says = (text: string) => ({ ask: async () => ({ text }) }) as unknown as Ai;
    assert.match((await notAGoal("search", "https://site.com/", says('{"testable": false, "why": "no thing to search for"}'))) ?? "", /not a test: no thing to search for/);
    assert.equal(await notAGoal("search", "https://site.com/", says("{}")), undefined);
    assert.equal(await notAGoal("search", "https://site.com/", { ask: async () => { throw new Error("down"); } } as unknown as Ai), undefined);
    // No AI: a borderline goal stands; a plainly vague one is still refused, with no AI asked.
    assert.equal(await notAGoal("search", "https://site.com/", undefined), undefined);
    let asked = 0;
    const counting = { ask: async () => ((asked++), { text: '{"testable": true}' }) } as unknown as Ai;
    assert.match((await notAGoal("your sentence here", "https://site.com/", counting)) ?? "", /placeholder/);
    assert.match((await notAGoal("asdf", "https://site.com/", counting)) ?? "", /keyboard/);
    assert.equal(await notAGoal("Open the Travel category", "https://site.com/", counting), undefined);
    assert.equal(asked, 0, "a clear goal or a plain placeholder never costs an AI ask");
  });
  it("the command line refuses it as a usage error, with examples for that site, and opens no browser", () => {
    const d = tmp();
    const r = cliRun(d, ["test", "your sentence here", "--url", "https://site.com", "--ai", "none"]);
    assert.equal(r.code, 2, r.err);
    // Wrapped at words to the terminal's width: read as one line here.
    const said = r.err.replace(/\n {2}(?! )/g, " ");
    assert.match(said, /"your sentence here" isn't a goal the tester can run on site\.com \(it's placeholder text, not a goal\), so nothing was planned or opened\./);
    assert.match(said, /Say what a person would do there and what they should see/);
    assert.equal((r.err.match(/npx contextmachines test ".+" --url https:\/\/site\.com\//g) ?? []).length, 3, r.err);
    assert.doesNotMatch(r.err, /\x1b\[/, "no colour with NO_COLOR");
    assert.equal(existsSync(join(d, "contextmachines", "runs")), false, "no run was started");
    const json = cliRun(d, ["test", "asdf", "--url", "https://site.com", "--ai", "none", "--json"]);
    assert.equal(json.code, 2);
    const answer = JSON.parse(json.out) as { ok: boolean; exit: number; examples: string[] };
    assert.equal(answer.ok, false);
    assert.equal(answer.examples.length, 3);
  });
  it("a bracket naming a button or a tag is part of the goal; only one holding placeholder words is a placeholder", () => {
    for (const g of ["Click [Save] and check the toast says Saved", "Press the [Sign up] button and check the form shows", "Check the page <title> is Home", "Click {{Continue}} and check the next page opens", "Open [Settings] > [Billing]"]) assert.equal(vagueGoal(g).verdict, "ok", g);
    for (const g of ["<goal>", "[describe the test]", "[your goal here]", "<your sentence>", "{{goal}}", "[Describe what to test]", "<text goes here>", "Test [your text]"]) assert.equal(vagueGoal(g).verdict, "vague", g);
  });
  it("a short goal not in English, or a short topic, is asked of the AI once, never refused by the rule", async () => {
    for (const g of ["Buscar zapatos rojos", "Suche nach Schuhen", "Chercher des chaussures", "pricing page", "the travel category"]) assert.equal(vagueGoal(g).verdict, "borderline", g);
    let asked = 0;
    const yes = { ask: async () => ((asked++), { text: '{"testable": true}' }) } as unknown as Ai;
    assert.equal(await notAGoal("Buscar zapatos rojos", "https://tienda.es/", yes), undefined);
    assert.equal(await notAGoal("Suche nach Schuhen", "https://laden.de/", yes), undefined);
    assert.equal(asked, 2, "each is one short AI question");
    // With no AI to ask, it stands and is planned as given.
    assert.equal(await notAGoal("Buscar zapatos rojos", "https://tienda.es/", undefined), undefined);
    // Placeholders, junk and filler words are still refused outright, in any case.
    for (const g of ["asdf", "lorem ipsum", "your sentence here", "test"]) assert.equal(vagueGoal(g).verdict, "vague", g);
  });
  it("a site's own saved goals are its examples", () => {
    assert.deepEqual(exampleGoals(["Open the Travel category", "Add an expense", "test"]), ["Open the Travel category", "Add an expense"]);
    assert.equal(exampleGoals([]).length, 3);
  });
});

describe("1b. the planner takes how from the notes, never what", () => {
  const NOTES = "To add an expense, use the account 'Company Visa'. An expense needs a date and an amount.";
  const EXPENSE = [step("Add and save an expense", { kind: "text_visible", text: "Expense saved" }, "Open Add expense, choose the account Company Visa and save")];
  const TRAVEL = [step("Open the Travel category", { kind: "url_contains", text: "travel" })];
  it("the planner's rules and its notes fence say so", () => {
    assert.match(PLAN_SYSTEM, /Plan only what the goal says\. Notes about the site.*never what to test/);
    assert.match(PLAN_SYSTEM, /never replace the goal with a task from the notes, and never add one to it/);
    assert.match(fenceNotes(NOTES, "plan"), /They say how, never what: plan only the goal/);
    assert.doesNotMatch(fenceNotes(NOTES, "act"), /They say how, never what/);
  });
  it("a plan with nothing of the goal, or whose last step comes from the notes, is a problem", () => {
    assert.match(planOffGoal(EXPENSE, "Open the Travel category", NOTES) ?? "", /none of the plan's steps is about the goal/);
    assert.equal(planOffGoal(TRAVEL, "Open the Travel category", NOTES), undefined);
    const extended = [...TRAVEL, step("Add an expense", { kind: "text_visible", text: "Expense saved" })];
    assert.match(planOffGoal(extended, "Open the Travel category", NOTES) ?? "", /last step \("Add an expense"\) comes from the notes/);
    // Notes that say how are fine: a step choosing the notes' account, inside a goal about expenses.
    const how = [step("Choose the Company Visa account", { kind: "none" }), step("Save the expense", { kind: "text_visible", text: "Expense saved" })];
    assert.equal(planOffGoal(how, "Add an expense", NOTES), undefined);
    // No notes: nothing to take from them.
    assert.equal(planOffGoal(EXPENSE, "Open the Travel category"), undefined);
  });
  it("planChecked asks again once, and a plan that still isn't the goal ends the run as couldn't-run", async () => {
    const opts = { vars: {}, known: { text: "", addresses: "", paths: [] }, mask: (s: string) => s, heldAgain: false as const };
    const noPage = {} as never;
    let asks = 0;
    await assert.rejects(planChecked(async () => ((asks++), EXPENSE), noPage, { ...opts, goal: "Open the Travel category", notes: NOTES }), (e: unknown) => {
      assert.ok(e instanceof CouldNotRun);
      assert.match(e.message, /the AI's plan didn't do what the goal says.*Say the goal in more words/);
      return true;
    });
    assert.equal(asks, 2);
    const told: (string | undefined)[] = [];
    const answers = [EXPENSE, TRAVEL];
    const steps = await planChecked(async (problem) => (told.push(problem), answers[told.length - 1]!), noPage, { ...opts, goal: "Open the Travel category", notes: NOTES });
    assert.deepEqual(steps, TRAVEL);
    assert.match(told[1] ?? "", /notes say how to work the site, never what to test/);
  });
});

// ---------------------------------------------------------------------------------------------
describe("2. notes belong to one site", () => {
  const EXPENSE_NOTE = "To add an expense, use the account 'Company Visa'.";
  it("context.md is the saved address's alone: another site gets none of it, and is told where its own go", () => {
    const out = join(tmp(), "contextmachines");
    writeContextFile(out, EXPENSE_NOTE);
    const home = { home: ["http://localhost:5173"] };
    assert.equal(notesForSite(out, { url: "http://localhost:5173/expenses", ...home }).notes, EXPENSE_NOTE);
    const away = notesForSite(out, { url: "https://site.com/", ...home });
    assert.equal(away.notes, "");
    assert.match(away.skipped ?? "", /weren't used for site\.com: they're for localhost:5173\. Notes for site\.com go in .*sites[\\/]site\.com[\\/]context\.md/);
    // No saved address: the old file belongs to no site this run can claim.
    const none = notesForSite(out, { url: "https://site.com/", home: [] });
    assert.equal(none.notes, "");
    assert.match(none.skipped ?? "", /the project has no saved address/);
    // The same host on another port is another site.
    assert.equal(notesForSite(out, { url: "http://localhost:3000/", ...home }).notes, "");
    // A saved test of the project's own app (identity) is at home on any of its addresses.
    assert.equal(notesForSite(out, { url: "https://preview-1.example.app/", ...home, homeByIdentity: true }).notes, EXPENSE_NOTE);
  });
  it("a site's own file and its '## host' section reach only that site", () => {
    const out = join(tmp(), "contextmachines");
    writeContextFile(out, `General fact.\n\n## shop.example.com\nThe shop's fact.\n## Orders\nStill the shop's.\n\n## other.example.org\nThe other's fact.`);
    const s = notesSections(`General fact.\n## shop.example.com\nThe shop's fact.`);
    assert.equal(s.general, "General fact.");
    assert.equal(s.hosts.get("shop.example.com"), "The shop's fact.");
    writeHostNotes(out, "https://site.com/x", "Site.com's own fact.");
    assert.ok(existsSync(hostNotesPathFor(out, "https://site.com/")));
    const home = ["https://shop.example.com"];
    const shop = notesForSite(out, { url: "https://shop.example.com/", home }).notes;
    assert.match(shop, /General fact/);
    assert.match(shop, /The shop's fact\.[\s\S]*## Orders|Still the shop's/);
    assert.doesNotMatch(shop, /other's fact|Site\.com's own/);
    const other = notesForSite(out, { url: "https://other.example.org/", home }).notes;
    assert.equal(other, "The other's fact.");
    const site = notesForSite(out, { url: "https://site.com/", home }).notes;
    assert.equal(site, "Site.com's own fact.");
    // The app's planner gets context.md for its environment in the same way.
    assert.doesNotMatch(notesTextFor(`General.\n## other.example.org\nOther.`, "https://shop.example.com/"), /Other/);
  });
  it("siteNotesFor with a site keeps --context, checks secrets, and without one reads as before", () => {
    const out = join(tmp(), "contextmachines");
    writeContextFile(out, EXPENSE_NOTE);
    assert.deepEqual(siteNotesFor(out, "Fact two.", [], { url: "https://site.com/", home: ["http://localhost:5173"] }).notes, "Fact two.");
    assert.equal(siteNotesFor(out).notes, EXPENSE_NOTE);
    mkdirSync(join(out, "sites", "site.com"), { recursive: true });
    writeFileSync(join(out, "sites", "site.com", "context.md"), "password: hunter2\n");
    assert.match(siteNotesFor(out, undefined, [], { url: "https://site.com/", home: [] }).problem ?? "", /password, key or token.*sites[\\/]site\.com[\\/]context\.md/);
  });
  it("the command line says the other site's notes weren't used, and where this site's go", async () => {
    const d = tmp();
    writeFileSync(join(d, "contextmachines.config.json"), JSON.stringify({ url: "http://localhost:5173" }));
    writeContextFile(join(d, "contextmachines"), EXPENSE_NOTE);
    const r = await cliRunAsync(d, ["test", "Open the Travel category and check it lists books", "--url", `${base}/close`, "--ai", "openai-compatible", "--model", "m"], plainEnv({ OPENAI_BASE_URL: "http://127.0.0.1:9/v1" }));
    assert.equal(r.code, 3, r.out + r.err);
    const host = new URL(base).host;
    assert.match(r.out, new RegExp(`Your notes in .*context\\.md weren't used for ${host.replace(/\./g, "\\.")}: they're for localhost:5173`));
    assert.match(r.err, new RegExp(`${host.replace(/\./g, "\\.")} didn't load in the test browser \\(it closed the connection without answering\\)`));
    assert.doesNotMatch(r.out + r.err, /Tell the tester about this site|NOT SURE/);
  });
});

// ---------------------------------------------------------------------------------------------
describe("2b. the notes hint names the file this site's notes are read from", () => {
  it("context.md at the project's own address; sites/<host>/context.md anywhere else", () => {
    const out = join(tmp(), "contextmachines");
    const home = ["http://localhost:5173"];
    assert.match(notesPathForSite(out, { url: "http://localhost:5173/expenses", home }), /contextmachines[\\/]context\.md$/);
    assert.match(notesPathForSite(out, { url: "https://site.com/x", home }), /contextmachines[\\/]sites[\\/]site\.com[\\/]context\.md$/);
    assert.match(notesPathForSite(out, { url: "https://site.com/", home: [] }), /sites[\\/]site\.com[\\/]context\.md$/);
    assert.match(notesPathForSite(out, { url: "https://preview.example.app/", home, homeByIdentity: true }), /contextmachines[\\/]context\.md$/);
    // What the hint names is read on that site: a rule written there reaches the next run.
    const away = { url: "https://site.com/", home };
    writeHostNotes(out, away.url, "The Save button is under More.");
    assert.equal(hostNotesPathFor(out, away.url), notesPathForSite(out, away));
    assert.match(notesForSite(out, away).notes, /Save button is under More/);
    const nudge = notesNudge({ verdict: "not_sure", steps: [{ verdict: "not_sure", reason: "The page said: Please choose an account first." }] }, notesPathForSite(out, away)) ?? "";
    assert.match(nudge, /sites[\\/]site\.com[\\/]context\.md/);
    assert.doesNotMatch(nudge, /contextmachines[\\/]context\.md/);
  });
  it("the command's hint uses that file, not context.md, for the run's site", () => {
    const src = readFileSync(fileURLToPath(new URL("./test-command.ts", import.meta.url)), "utf8");
    assert.match(src, /notesWhere = notesPathForSite\(outDir, notesSite\(url, saved\?\.identity\)\)/);
    assert.match(src, /notesNudge\(result, `\$\{shown\(notesWhere\)\}/);
    assert.doesNotMatch(src, /notesNudge\(result, `\$\{shown\(contextPathFor/);
  });
});

describe("3. a site that didn't load is couldn't-run, never NOT SURE", () => {
  /** A planner that must never be asked: nothing to plan on a page that didn't load. */
  const never = (): TesterBrain & { asks: number } => {
    const b = { asks: 0, async plan() { b.asks++; return [step("Open Travel", { kind: "text_visible", text: "Travel" })]; }, async decide() { b.asks++; return { type: "done" as const }; } };
    return b;
  };
  const expectDidntLoad = async (url: string, reason: RegExp) => {
    const brain = never();
    await assert.rejects(runTest({ goal: "Open the Travel category", url, dir: tmp(), browser, brain, checkWaitMs: 300 }), (e: unknown) => {
      assert.ok(e instanceof CouldNotRun, String(e));
      assert.match(e.message, /didn't load in the test browser/);
      assert.match(e.message, reason);
      assert.match(e.message, /Check the address, or try again; if it opens in your own browser, the site may block automated browsers\./);
      assert.doesNotMatch(e.message, /context\.md|net::|ERR_/);
      return true;
    });
    assert.equal(brain.asks, 0, "no AI asked on a page that didn't load");
  };
  it("a server that closes the connection", async () => expectDidntLoad(`${base}/close`, /\(it closed the connection without answering\)/));
  it("an address that doesn't exist (.invalid)", async () => expectDidntLoad("http://nothing-here.invalid/", /\(the address wasn't found\)/));
  it("a start page that sends the browser on to an address that doesn't load", async () => expectDidntLoad(`${base}/late`, /\(it closed the connection without answering\)/));
  it("plain reasons for the browser's codes; the hint adds nothing more", () => {
    assert.equal(loadReason("net::ERR_NAME_NOT_RESOLVED"), "the address wasn't found");
    assert.equal(loadReason("page.goto: Timeout 30000ms exceeded."), "it didn't answer in time");
    assert.equal(loadReason("net::ERR_CONNECTION_RESET"), "the connection was cut off");
    assert.equal(loadReason("net::ERR_SOMETHING_NEW"), "the page didn't load");
    assert.equal(openError("site.com", new Error("page.goto: Timeout 30000ms exceeded.")), didntLoad("site.com", "it didn't answer in time"));
    assert.match(openError("localhost:4599", new Error("net::ERR_CONNECTION_REFUSED")), /nothing is answering at localhost:4599: is the app running\?/);
    assert.equal(couldNotHint(didntLoad("site.com", "it didn't answer in time")), "Nothing was tested, so this isn't a FAIL.");
  });
  it("the notes nudge is only for a rule of the site, never a load error, a timeout or the AI stuck on an error page", () => {
    const nudge = (reason: string, verdict = "not_sure") => notesNudge({ verdict, steps: [{ verdict, reason }] }, "contextmachines/context.md");
    for (const r of [
      `${PAGE_DIDNT_LOAD} (the address wasn't found), so this step couldn't be checked`,
      "the AI was stuck: the page is chrome-error://chromewebdata/",
      "the AI was stuck: net::ERR_NAME_NOT_RESOLVED",
      "site.com didn't load in the test browser (it didn't answer in time)",
      "it ran out of time (2 minutes)",
      "the AI couldn't answer: 529 overloaded",
      "it didn't answer in time",
      "the check didn't hold: 'Travel' wasn't on the page",
    ]) assert.equal(nudge(r), undefined, r);
    assert.match(nudge("the AI was stuck: the form says 'An exit is required'") ?? "", /^Tell the tester about this site: if it got stuck on a rule of your site/);
    assert.match(nudge("the site refused the save: 'Account not allowed for manual expenses'", "blocked") ?? "", /write the rule in contextmachines\/context\.md/);
  });
});

// ---------------------------------------------------------------------------------------------
describe("4. a navigation step's check that is already on the start page", () => {
  it("is checked by the address its link opens instead; a link it only names, or two alike, are left", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/`);
      const open = step("Open the Travel category", { kind: "text_visible", text: "Travel" }, "Click the Travel link in the categories list");
      assert.equal(navigationStep(open), true);
      const fixed = await navChecksOffStart(page, [open], [0]);
      assert.deepEqual(fixed.steps[0]!.check, { kind: "url_contains", text: "/catalogue/category/books/travel_2/index.html" });
      assert.match(fixed.mended[0]!, /already on the start page/);
      // Two links named Poetry to different addresses: which one is a guess, so it is left.
      const poetry = step("Open the Poetry category", { kind: "text_visible", text: "Poetry" });
      assert.deepEqual((await navChecksOffStart(page, [poetry], [0])).steps[0]!.check, poetry.check);
      // A step that adds or types isn't only going somewhere; one that only names the link isn't going to it.
      const add = step("Add Travel to the basket", { kind: "text_visible", text: "Travel" });
      assert.equal(navigationStep(add), false);
      assert.deepEqual((await navChecksOffStart(page, [add], [0])).steps[0]!.check, add.check);
      const see = step("Open the menu and check Travel is listed", { kind: "text_visible", text: "Travel" });
      assert.deepEqual((await navChecksOffStart(page, [see], [0])).steps[0]!.check, see.check);
      // A step whose check didn't hold at the start is never touched.
      assert.deepEqual((await navChecksOffStart(page, [open], [])).steps[0]!.check, open.check);
    } finally {
      await page.close();
    }
  });
  it("planChecked mends it when the planner, asked again, still checks the menu's own link", async () => {
    const page = await browser.newPage();
    try {
      await page.goto(`${base}/`);
      const plan = [step("Open the Travel category", { kind: "text_visible", text: "Travel" }, "Click Travel in the categories list")];
      const said: string[] = [];
      const steps = await planChecked(async () => plan, page, { goal: "Open the Travel category", vars: {}, known: { text: "Travel Mystery Poetry All products", addresses: "", paths: [] }, mask: (s) => s, onAgain: (w) => said.push(w) });
      assert.deepEqual(steps[0]!.check, { kind: "url_contains", text: "/catalogue/category/books/travel_2/index.html" });
      assert.ok(said.some((w) => /Kept the plan, mended: step 1's check was already on the start page/.test(w)), said.join("; "));
    } finally {
      await page.close();
    }
  });
  it("no wrong pass: the mended check fails when the step opens the wrong category, and passes on the right one", async () => {
    const run = (moves: string) => runTest({
      goal: "Open the Travel category", url: `${base}/`, dir: tmp(), browser, checkWaitMs: 300,
      brain: {
        async plan() {
          return [step("Open the Travel category", { kind: "text_visible", text: "Travel" }, "Click Travel in the categories list")];
        },
        async decide(input) {
          if (input.history.length) return { type: "done" };
          const ref = new RegExp(`\\[(e\\d+)\\] link "${moves}"`).exec(input.snapshot)?.[1] ?? "e9999";
          return { type: "click", ref };
        },
      },
    });
    const wrong = await run("Mystery");
    assert.notEqual(wrong.result.verdict, "pass", "Mystery is not Travel");
    const right = await run("Travel");
    assert.equal(right.result.verdict, "pass", JSON.stringify(right.result.steps.map((s) => s.reason)));
    assert.equal(right.result.steps[0]!.check.kind, "url_contains");
  });
});

describe("bracketed names of real tabs and buttons", () => {
  it("are goals, while a goal that is mostly a placeholder is refused", async () => {
    const { vagueGoal } = await import("../packages/scanner/src/tester/goalcheck.ts");
    for (const g of ["Open [My Orders] and check it lists an order", "Click [Your Account] and check the email shows", "Click the [Description] tab and check it shows the size", "Open the [Text] tab and check Bold shows"]) assert.equal(vagueGoal(g).verdict, "ok", g);
    for (const g of ["<goal>", "[describe the test]", "[your goal here]"]) assert.equal(vagueGoal(g).verdict, "vague", g);
  });
});
