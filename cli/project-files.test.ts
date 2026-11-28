// Project files (a Files list and @filename in steps): files kept in contextmachines/files/
// that a goal or step names as @expenses.csv, uploaded by name only, never anything else from disk. The
// name rules first, then a real browser on a local page whose file input receives the file (and a button
// that opens a file picker), a saved test that replays the upload by name with no AI, a goal naming a
// file the folder doesn't have (BLOCKED PROJECT_FILE_MISSING, nothing opened), and the app's API.
//   node --test cli/project-files.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { launch } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { addProjectFile, cleanFileName, fileMentions, listProjectFiles, missingProjectFiles, PROJECT_FILE_MAX_BYTES, projectFile, projectFileMissingWords, removeProjectFile, safeFileName } from "../packages/scanner/src/tester/files.ts";
import type { SavedTest } from "../packages/scanner/src/tester/cache.ts";
import type { Action, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";
import { uploadFile } from "../packages/scanner/src/tester/widgets.ts";
import { codeFix } from "./signin.ts";
import { blockedGroupOf } from "./app/data/history.ts";
import { actQuestion, filesLine } from "./test-command.ts";
import { markSignInOk } from "./accounts.ts";
import { createApp, type AppHost } from "./app/wire.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-files-"));
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const CSV = "date,merchant,amount\n2026-01-02,Corner Cafe,10\n2026-01-03,Book Shop,5\n";

describe("a project file's name", () => {
  it("is a plain name with an ending: no path, no '..', not hidden", () => {
    for (const ok of ["expenses.csv", "Invoice 2026-01.pdf", "a_b-c.JSON", "x.tar"]) assert.equal(safeFileName(ok), true, ok);
    for (const no of ["../expenses.csv", "a/b.csv", "a\\b.csv", ".env", ".hidden.csv", "expenses", "expenses.", "..csv", "a..b.csv", " lead.csv", "x".repeat(101) + ".csv", "", "/etc/hosts"]) assert.equal(safeFileName(no), false, no);
  });
  it("is cleaned when a file is added: folders dropped, odd letters made dashes, leading dots gone", () => {
    assert.equal(cleanFileName("C:\\Users\\me\\expenses.csv"), "expenses.csv");
    assert.equal(cleanFileName("../../etc/passwd.txt"), "passwd.txt");
    assert.equal(cleanFileName(".bashrc.txt"), "bashrc.txt");
    assert.equal(cleanFileName("my expenses (jan).csv"), "my expenses -jan-.csv");
    assert.equal(cleanFileName("résumé.pdf"), "resume.pdf");
    assert.equal(cleanFileName("a..b.csv"), "a.b.csv");
    assert.equal(cleanFileName("noending"), undefined);
    assert.equal(cleanFileName("..."), undefined);
    const long = cleanFileName("y".repeat(300) + ".csv")!;
    assert.ok(long.length <= 100 && long.endsWith(".csv"), long);
  });
  it("is read from words as @name.ext, never from an email address or a handle", () => {
    assert.deepEqual(fileMentions("import my expenses from @expenses.csv, then attach @Invoice-1.pdf."), ["expenses.csv", "Invoice-1.pdf"]);
    assert.deepEqual(fileMentions("email me at avery@example.com or @john.doe or @everyone"), []);
    assert.deepEqual(fileMentions("use @john.doe", ["john.doe"]), ["john.doe"], "a name the folder has counts whatever its ending");
    assert.deepEqual(fileMentions("upload @../secret.csv"), []);
  });
});

describe("a project file is given only from its folder, by name", () => {
  it("finds it, and refuses a missing one, a path, a link out of the folder, a big one and a key", () => {
    const root = tmp();
    const dir = join(root, "files");
    mkdirSync(dir);
    writeFileSync(join(dir, "expenses.csv"), CSV);
    writeFileSync(join(root, "outside.csv"), "secret");
    symlinkSync(join(root, "outside.csv"), join(dir, "link.csv"));
    writeFileSync(join(dir, "key.txt"), "-----BEGIN " + "RSA PRIVATE KEY-----\nabc\n");
    writeFileSync(join(dir, "big.csv"), Buffer.alloc(PROJECT_FILE_MAX_BYTES + 1));
    const got = projectFile(dir, "@expenses.csv");
    assert.ok("path" in got && readFileSync(got.path, "utf8") === CSV);
    assert.match((projectFile(dir, "@gone.csv") as { refused: string }).refused, /^PROJECT_FILE_MISSING/);
    assert.match((projectFile(dir, "@../outside.csv") as { refused: string }).refused, /isn't a project file's name/);
    assert.match((projectFile(dir, "@link.csv") as { refused: string }).refused, /leads outside/);
    assert.match((projectFile(dir, "@key.txt") as { refused: string }).refused, /reads as a key/);
    assert.match((projectFile(dir, "@big.csv") as { refused: string }).refused, /10 MB/);
    assert.match((projectFile(undefined, "@expenses.csv") as { refused: string }).refused, /^PROJECT_FILE_MISSING/);
    // The list has plain files only: the link is left out.
    assert.deepEqual(listProjectFiles(dir).map((f) => f.name), ["big.csv", "expenses.csv", "key.txt"]);
  });
  it("an upload's value @name (or its plain name, when the folder has it) gives the project file", () => {
    const dir = tmp();
    writeFileSync(join(dir, "expenses.csv"), CSV);
    const a = uploadFile("@expenses.csv", { projectFiles: dir });
    assert.ok("path" in a && a.project === true, JSON.stringify(a));
    const b = uploadFile("expenses.csv", { projectFiles: dir });
    assert.ok("path" in b && b.project === true, JSON.stringify(b));
    assert.match((uploadFile("@expenses.csv", {}) as { refused: string }).refused, /PROJECT_FILE_MISSING/);
    // A sample kind is still a sample.
    assert.equal((uploadFile("csv", { projectFiles: dir, samples: tmp() }) as { sample?: string }).sample, "csv");
  });
  it("adds and deletes files under safe names only", () => {
    const dir = join(tmp(), "files");
    assert.deepEqual(addProjectFile(dir, "../../expenses.csv", Buffer.from(CSV)), { name: "expenses.csv" });
    assert.equal(readFileSync(join(dir, "expenses.csv"), "utf8"), CSV);
    assert.match((addProjectFile(dir, "noending", Buffer.from("x")) as { error: string }).error, /can't be kept/);
    assert.match((addProjectFile(dir, "k.pem.txt", Buffer.from("-----BEGIN OPENSSH PRIVATE KEY-----")) as { error: string }).error, /reads as a key/);
    assert.equal(removeProjectFile(dir, "../expenses.csv"), false);
    assert.equal(removeProjectFile(dir, "expenses.csv"), true);
    assert.equal(existsSync(join(dir, "expenses.csv")), false);
  });
  it("a missing file's words name it and say where to put it; its code is a setup one with a fix", () => {
    const dir = tmp();
    writeFileSync(join(dir, "have.csv"), "x");
    assert.deepEqual(missingProjectFiles(dir, "import @have.csv and @expenses.csv"), ["expenses.csv"]);
    assert.match(projectFileMissingWords(["expenses.csv"]), /^PROJECT_FILE_MISSING: @expenses\.csv isn't in the project's files.*contextmachines\/files\//);
    assert.match(codeFix("PROJECT_FILE_MISSING", { label: "owner" }, "https://shop.example.test/"), /contextmachines\/files\//);
    assert.equal(blockedGroupOf({ code: "PROJECT_FILE_MISSING", steps: [] }), "setup");
  });
  it("the actor is told the files by name only", () => {
    assert.equal(filesLine(["expenses.csv"]), 'Project files you may upload (upload with value "@name"; no other file of the person\'s): @expenses.csv');
    const q = actQuestion({ goal: "g", step: { title: "t", intent: "i", check: { kind: "none" } } as PlannedStep, n: 1, of: 1, url: "http://x/", title: "x", snapshot: "", history: [], vars: [], files: ["expenses.csv"] });
    assert.match(q, /Project files you may upload.*@expenses\.csv/);
  });
});

// ---------------------------------------------------------------------------------------------
// A real browser on a local page.

let browser: Browser;
let site: Server;
let siteUrl = "";
const got: { name: string; body: string }[] = [];
const PAGE = (body: string) => `<!doctype html><html><head><title>Import</title></head><body><h1>Import expenses</h1>${body}<p id="out"></p><script>
function send(f) { f.text().then(function (t) { return fetch("/got", { method: "POST", headers: { "x-name": f.name }, body: t }).then(function () { document.getElementById("out").textContent = "Imported " + f.name + ": " + (t.trim().split("\\n").length - 1) + " rows"; }); }); }
</script></body></html>`;

before(async () => {
  browser = await launch();
  site = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "POST" && url.pathname === "/got") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        got.push({ name: String(req.headers["x-name"] ?? ""), body });
        res.writeHead(204).end();
      });
      return;
    }
    const html = (s: string) => res.writeHead(200, { "content-type": "text/html" }).end(s);
    if (url.pathname === "/") return html(PAGE(`<label>Expenses file <input type="file" accept=".csv" onchange="send(this.files[0])"></label>`));
    // A button that opens a file picker, with no file field of its own on the page.
    if (url.pathname === "/picker") return html(PAGE(`<button type="button" onclick="var i=document.createElement('input');i.type='file';i.onchange=function(){send(i.files[0])};i.click()">Choose expenses</button>`));
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => site.listen(0, "127.0.0.1", () => done()));
  siteUrl = `http://127.0.0.1:${(site.address() as AddressInfo).port}/`;
});
after(async () => {
  await browser?.close();
  site?.close();
});

const GOAL = "Import my expenses from @expenses.csv";
const STEP: PlannedStep = { title: "Import the expenses", intent: "Upload @expenses.csv into the Expenses file field", check: { kind: "text_visible", text: "Imported expenses.csv: 2 rows" } };
function brainOf(pick: (snapshot: string) => string, seen: DecideInput[], plans = { n: 0 }): TesterBrain {
  let i = 0;
  return {
    async plan() {
      plans.n++;
      return [STEP];
    },
    async decide(input: DecideInput): Promise<Action> {
      seen.push(input);
      return i++ === 0 ? { type: "upload", ref: pick(input.snapshot), value: "@expenses.csv" } : { type: "done" };
    },
  };
}
const refFor = (re: RegExp) => (snapshot: string) => {
  const m = re.exec(snapshot);
  if (!m) throw new Error(`not found in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

describe("an upload of a project file, in a real browser", () => {
  it("gives @expenses.csv to the page's file input, saves the test, and replays it by name with no AI", async () => {
    const files = tmp();
    writeFileSync(join(files, "expenses.csv"), CSV);
    writeFileSync(join(files, "other.pdf"), "%PDF-1.4");
    got.length = 0;
    const seen: DecideInput[] = [];
    const first = await runTest({ goal: GOAL, url: siteUrl, dir: tmp(), browser, brain: brainOf(refFor(/\[(e\d+)\] button "(?:Expenses file|Choose File)[^"]*"/), seen), projectFiles: files, noMedia: true, checkWaitMs: 800 });
    assert.equal(first.result.verdict, "pass", JSON.stringify(first.result.steps, null, 1));
    assert.deepEqual(got, [{ name: "expenses.csv", body: CSV }], "the page received the file itself");
    assert.deepEqual(seen[0]!.files, ["expenses.csv", "other.pdf"], "the actor is told the project's files by name");
    assert.ok(first.save, "a pass is saved");
    const upload = first.save!.steps.flatMap((s) => (s as { actions?: { type: string; value?: string }[] }).actions ?? []).find((a) => a.type === "upload");
    assert.equal(upload?.value, "@expenses.csv", "saved by the file's name, never a path");
    got.length = 0;
    const saved: SavedTest = { version: 1, savedAt: new Date().toISOString(), ...first.save! } as SavedTest;
    const again = await runTest({ goal: GOAL, url: siteUrl, dir: tmp(), browser, saved, projectFiles: files, noMedia: true, checkWaitMs: 800 });
    assert.equal(again.result.verdict, "pass", JSON.stringify(again.result.steps, null, 1));
    assert.deepEqual(got, [{ name: "expenses.csv", body: CSV }]);
  });
  it("answers the file picker a button opens", async () => {
    const files = tmp();
    writeFileSync(join(files, "expenses.csv"), CSV);
    got.length = 0;
    const { result } = await runTest({ goal: GOAL, url: siteUrl + "picker", dir: tmp(), browser, brain: brainOf(refFor(/\[(e\d+)\] button "Choose expenses"/), []), projectFiles: files, noMedia: true, checkWaitMs: 800 });
    assert.equal(result.verdict, "pass", JSON.stringify(result.steps, null, 1));
    assert.deepEqual(got, [{ name: "expenses.csv", body: CSV }]);
  });
  it("a goal naming a file the folder doesn't have is BLOCKED PROJECT_FILE_MISSING, with nothing planned or opened", async () => {
    const files = tmp();
    const plans = { n: 0 };
    got.length = 0;
    const { result } = await runTest({ goal: GOAL, url: siteUrl, dir: tmp(), browser, brain: brainOf(() => "e1", [], plans), projectFiles: files, noMedia: true });
    assert.equal(result.verdict, "blocked");
    assert.equal(result.code, "PROJECT_FILE_MISSING");
    assert.match(result.steps[0]!.reason!, /@expenses\.csv isn't in the project's files.*contextmachines\/files\//);
    assert.equal(plans.n, 0);
    assert.deepEqual(got, []);
  });
  it("never uploads a file from outside the folder, whatever the value says", async () => {
    const root = tmp();
    const files = join(root, "files");
    mkdirSync(files);
    writeFileSync(join(files, "expenses.csv"), CSV);
    writeFileSync(join(root, "secret.csv"), "do,not,send\n");
    got.length = 0;
    let i = 0;
    const brain: TesterBrain = {
      async plan() { return [STEP]; },
      async decide(input) {
        const ref = refFor(/\[(e\d+)\] button "(?:Expenses file|Choose File)[^"]*"/)(input.snapshot);
        return i++ === 0 ? { type: "upload", ref, value: "@../secret.csv" } : { type: "stuck", why: "no file" };
      },
    };
    const { result } = await runTest({ goal: GOAL, url: siteUrl, dir: tmp(), browser, brain, projectFiles: files, noMedia: true, checkWaitMs: 500 });
    assert.notEqual(result.verdict, "pass");
    assert.deepEqual(got, []);
  });
});

describe("the app's Files API", () => {
  async function rig() {
    const dir = tmp();
    const outDir = join(dir, "contextmachines");
    const host = {
      outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
      emit: () => {}, busy: () => false, stop: async () => false, run: () => undefined, begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
      viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
      accountsView: () => ({ ok: true, host: "shop.example.test", accounts: [] }),
    } as unknown as AppHost;
    markSignInOk(outDir, "shop.example.test");
    const app = createApp(host);
    const call = async (method: string, path: string, body?: unknown) => {
      const r = await app.data.dispatch(method, path, body);
      return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
    };
    const made = await call("POST", "/api/projects", { name: "Shop", url: "https://shop.example.test/" });
    return { call, pid: (made.body.project as { id: string }).id, outDir };
  }
  it("lists, adds (under a safe name, into contextmachines/files/) and deletes", async () => {
    const r = await rig();
    assert.deepEqual((await r.call("GET", `/api/projects/${r.pid}/files`)).body.files, []);
    const add = await r.call("POST", `/api/projects/${r.pid}/files`, { name: "../my expenses.csv", data: Buffer.from(CSV).toString("base64") });
    assert.equal(add.status, 201, JSON.stringify(add.body));
    assert.equal(add.body.name, "my expenses.csv");
    assert.deepEqual(add.body.files, [{ name: "my expenses.csv", bytes: CSV.length }]);
    assert.equal(readFileSync(join(r.outDir, "files", "my expenses.csv"), "utf8"), CSV);
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/files`, { name: "x.csv", data: "not base64!" })).status, 400);
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/files`, { name: "noending", data: "eA==" })).status, 400);
    assert.equal((await r.call("POST", `/api/projects/${r.pid}/files/delete`, { name: "../my expenses.csv" })).status, 404);
    const del = await r.call("POST", `/api/projects/${r.pid}/files/delete`, { name: "my expenses.csv" });
    assert.equal(del.status, 200);
    assert.deepEqual(del.body.files, []);
    assert.equal(existsSync(join(r.outDir, "files", "my expenses.csv")), false);
  });
});
