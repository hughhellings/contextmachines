// Screen size per test (the presets in packages/scanner/src/tester/viewport.ts): the table, the
// terminal's --viewport (and --phone as mobile), a saved test that keeps its size, and a run that gets
// the right one: a real browser on a tiny local page, a saved test replayed with no AI and no network.
//   node --test cli/viewport.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser } from "playwright";
import { KNOWN_RULES, readSaved, writeSaved, type SavedTest } from "../packages/scanner/src/tester/cache.ts";
import { launch, sizeOptions, SIZE, PHONE } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import { DEFAULT_VIEWPORT, VIEWPORT_NAMES, VIEWPORTS, viewportFromFlags, viewportName, viewportOf, viewportWords } from "../packages/scanner/src/tester/viewport.ts";
import { TEST_OPTIONS } from "./test-command.ts";
import { markSetupOk } from "./accounts.ts";
import type { PlanStep, TestDef } from "./app/contracts.ts";
import { createApp, type AppHost, type AppItem } from "./app/wire.ts";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-viewport-"));
  dirs.push(d);
  return d;
};

describe("the presets", () => {
  it("are the four presets, desktop by default; mobile and tablet have touch", () => {
    assert.deepEqual([...VIEWPORT_NAMES], ["desktop", "desktop-hd", "mobile", "tablet"]);
    assert.deepEqual(VIEWPORT_NAMES.map((n) => [VIEWPORTS[n].width, VIEWPORTS[n].height, VIEWPORTS[n].touch]), [[1280, 800, false], [1920, 1080, false], [390, 844, true], [768, 1024, true]]);
    assert.equal(DEFAULT_VIEWPORT, "desktop");
    // The engine's own defaults are the same sizes.
    assert.deepEqual({ width: VIEWPORTS.desktop.width, height: VIEWPORTS.desktop.height }, SIZE);
    assert.deepEqual({ width: VIEWPORTS.mobile.width, height: VIEWPORTS.mobile.height }, PHONE);
  });
  it("give the browser touch and the mobile layout for a phone and a tablet, never for a desktop", () => {
    assert.deepEqual(sizeOptions(viewportOf("tablet")), { viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true });
    assert.deepEqual(sizeOptions(viewportOf("mobile")), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    assert.deepEqual(sizeOptions(viewportOf("desktop-hd")), { viewport: { width: 1920, height: 1080 } });
    assert.deepEqual(sizeOptions(viewportOf("desktop")), { viewport: { width: 1280, height: 800 } });
    // A size that doesn't say: narrow is a phone, as before.
    assert.deepEqual(sizeOptions(PHONE), { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    assert.deepEqual(sizeOptions(), { viewport: { width: 1280, height: 800 } });
  });
  it("are said plainly", () => {
    assert.equal(viewportWords(viewportOf("tablet")), "Tablet 768 × 1024");
    assert.equal(viewportWords(viewportOf("desktop-hd")), "Desktop HD 1920 × 1080");
    assert.equal(viewportWords({ width: 500, height: 600 }), "500 × 600");
  });
});

describe("--viewport and --phone", () => {
  it("takes a preset's name, in any case", () => {
    assert.deepEqual(viewportFromFlags({ viewport: "tablet" }), { name: "tablet" });
    assert.deepEqual(viewportFromFlags({ viewport: " Desktop-HD " }), { name: "desktop-hd" });
    assert.equal(viewportName("ipad"), undefined);
    assert.equal(viewportName(3), undefined);
  });
  it("keeps --phone working as mobile, and says nothing when neither is given", () => {
    assert.deepEqual(viewportFromFlags({ phone: true }), { name: "mobile" });
    assert.deepEqual(viewportFromFlags({ phone: true, viewport: "mobile" }), { name: "mobile" });
    assert.deepEqual(viewportFromFlags({}), {});
  });
  it("refuses a size it doesn't know, naming the choices, and --phone with another size", () => {
    const bad = viewportFromFlags({ viewport: "huge" });
    assert.ok("error" in bad);
    assert.match(bad.error, /^--viewport takes desktop \(1280 × 800\), desktop-hd \(1920 × 1080\), mobile \(390 × 844\), tablet \(768 × 1024\), not "huge"\.$/);
    const both = viewportFromFlags({ phone: true, viewport: "tablet" });
    assert.ok("error" in both);
    assert.match(both.error, /--phone is --viewport mobile/);
  });
  it("is in the help", () => {
    const help = new Map(TEST_OPTIONS);
    assert.match(help.get("--viewport <size>") ?? "", /desktop \(1280 × 800, the default\), desktop-hd \(1920 × 1080\), mobile \(390 × 844\) or tablet \(768 × 1024\)/);
    assert.equal(help.get("--phone"), "the same as --viewport mobile");
  });
});

const test = (o: Partial<SavedTest> = {}): Omit<SavedTest, "version" | "savedAt"> => ({
  rules: KNOWN_RULES, goal: "See the size", url: "https://shop.example.test/", steps: [{ title: "See it", intent: "Look at the page", check: { kind: "text_visible", text: "Hello" }, actions: [] }], ...o,
});

describe("a saved test keeps its size", () => {
  it("round trips; desktop isn't written; a size it doesn't know is read as none", () => {
    const path = join(tmp(), "t.json");
    writeSaved(path, { ...test(), viewport: "tablet" });
    assert.equal(readSaved(path).viewport, "tablet");
    assert.equal(JSON.parse(readFileSync(path, "utf8")).viewport, "tablet");
    writeSaved(path, { ...test(), viewport: "desktop" });
    assert.equal(readSaved(path).viewport, undefined);
    assert.equal("viewport" in JSON.parse(readFileSync(path, "utf8")), false);
    const raw = JSON.parse(readFileSync(path, "utf8"));
    writeFileSync(path, JSON.stringify({ ...raw, viewport: "watch" }));
    assert.equal(readSaved(path).viewport, undefined);
  });
  it("a save that doesn't say (a healed replay, a run at another size for once) keeps the file's own", () => {
    const path = join(tmp(), "t.json");
    writeSaved(path, { ...test(), viewport: "mobile" });
    writeSaved(path, test());
    assert.equal(readSaved(path).viewport, "mobile");
  });
});

let browser: Browser;
let server: Server;
let base = "";
before(async () => {
  browser = await launch();
  server = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Size</title><p id="o">Hello</p><script>o.textContent = "Hello at " + innerWidth + " wide, " + (navigator.maxTouchPoints > 0 ? "touch" : "mouse");</script>`);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
after(async () => {
  await browser?.close();
  await new Promise((ok) => server?.close(ok));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const sees = (text: string): SavedTest => ({ version: 1, savedAt: "", ...test({ url: base, steps: [{ title: "See it", intent: "Look at the page", check: { kind: "text_visible", text }, actions: [] }] }) });

describe("the run gets the right size", () => {
  it("a saved test replays at its own size, with touch for a tablet, and the result says it", async () => {
    const saved = { ...sees("Hello at 768 wide, touch"), viewport: "tablet" as const };
    const { result } = await runTest({ goal: saved.goal, url: base, dir: tmp(), browser, saved, noMedia: true });
    assert.equal(result.steps[0]!.verdict, "passed", String(result.steps[0]!.reason));
    assert.deepEqual(result.viewport, { width: 768, height: 1024, name: "tablet" });
  });
  it("a size given for the run wins over the saved test's own", async () => {
    const saved = { ...sees("Hello at 1920 wide, mouse"), viewport: "tablet" as const };
    const { result } = await runTest({ goal: saved.goal, url: base, dir: tmp(), browser, saved, noMedia: true, viewport: viewportOf("desktop-hd") });
    assert.equal(result.steps[0]!.verdict, "passed", String(result.steps[0]!.reason));
    assert.deepEqual(result.viewport, { width: 1920, height: 1080, name: "desktop-hd" });
  });
  it("with none said, it runs at desktop, as before, and the result says no size", async () => {
    const { result } = await runTest({ goal: "See the size", url: base, dir: tmp(), browser, saved: sees("Hello at 1280 wide, mouse"), noMedia: true });
    assert.equal(result.steps[0]!.verdict, "passed", String(result.steps[0]!.reason));
    assert.equal(result.viewport, undefined);
  });
});

// The app: a test's size in the editor, kept in its file, and the run item that carries it (a fake host, as setup-steps.test.ts).
async function rig() {
  const dir = tmp();
  const outDir = join(dir, "contextmachines");
  const ran: AppItem[][] = [];
  const host = {
    outDir, projectDir: dir, ai: undefined, vars: {}, mask: (s: string) => s, allowHosts: [], headed: false,
    emit: () => {}, busy: () => false, stop: async () => false, run: (items: AppItem[]) => void ran.push(items), begin: () => { throw new Error("unused"); }, launch: () => { throw new Error("unused"); },
    viewers: () => 0, runDirs: new Map(), fileUrl: () => "", nextId: () => "1",
    accountsView: () => ({ ok: true, host: "shop.example.test", accounts: [] }),
  } as unknown as AppHost;
  const app = createApp(host);
  const call = async (method: string, path: string, body?: unknown) => {
    const r = await app.data.dispatch(method, path, body);
    return { status: r.status, body: r.body as Record<string, unknown> & { ok: boolean; error?: string } };
  };
  const made = await call("POST", "/api/projects", { name: "Shop", url: "https://shop.example.test/" });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return { call, pid: (made.body.project as { id: string }).id, ran, dir };
}
const look: PlanStep = { id: "s1", title: "See the shop", intent: "Look at the shop", check: { kind: "text_visible", text: "Shop" }, kind: "assert", checkMode: "measured", enabled: true };

describe("the app", () => {
  it("saves a test's size in the test and its file, and its runs get it", async () => {
    const r = await rig();
    const made = await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Shop", goal: "see the shop", steps: [look], origin: "describe", viewport: "tablet" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const t = made.body.test as TestDef;
    assert.equal(t.viewport, "tablet");
    assert.equal(readSaved(join(r.dir, t.file!)).viewport, "tablet");
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t.id, source: "manual" });
    assert.equal(r.ran[0]![0]!.viewport, "tablet");
    // Run all runs each test at its own.
    await r.call("POST", "/api/runs", { projectId: r.pid, all: true, source: "manual" });
    assert.equal(r.ran[1]![0]!.viewport, "tablet");
  });
  it("the editor's pick is for that run; desktop clears the test's own; a size it doesn't know is refused", async () => {
    const r = await rig();
    const t = (await r.call("POST", `/api/projects/${r.pid}/tests`, { name: "Shop", goal: "see the shop", steps: [look], origin: "describe", viewport: "mobile" })).body.test as TestDef;
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t.id, steps: [look], viewport: "desktop-hd", source: "manual" });
    assert.equal(r.ran[0]![0]!.viewport, "desktop-hd");
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "see the shop", viewport: "tablet", source: "manual" });
    assert.equal(r.ran[1]![0]!.viewport, "tablet");
    const cleared = await r.call("POST", `/api/tests/${t.id}`, { viewport: "desktop" });
    assert.equal((cleared.body.test as TestDef).viewport, undefined);
    assert.equal(readSaved(join(r.dir, t.file!)).viewport, undefined);
    await r.call("POST", "/api/runs", { projectId: r.pid, testId: t.id, source: "manual" });
    assert.equal(r.ran[2]![0]!.viewport, undefined, "desktop: the default");
    const bad = await r.call("POST", `/api/tests/${t.id}`, { viewport: "watch" });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error ?? "", /screen size is one of desktop, desktop-hd, mobile, tablet/);
    assert.equal((await r.call("POST", "/api/runs", { projectId: r.pid, testId: t.id, viewport: "huge", source: "manual" })).status, 400);
  });
  it("a setup runs at its test's size", async () => {
    const r = await rig();
    markSetupOk(join(r.dir, "contextmachines"), "shop.example.test");
    await r.call("POST", "/api/runs", { projectId: r.pid, goal: "edit the item called Test", before: "make an item called Test", after: "delete it", viewport: "mobile", source: "manual" });
    assert.deepEqual(r.ran[0]!.map((i) => [i.fixture?.role ?? "test", i.viewport]), [["before", "mobile"], ["test", "mobile"], ["after", "mobile"]]);
  });
  it("a test saved by the terminal at a size lists with it", async () => {
    const r = await rig();
    writeSaved(join(r.dir, "contextmachines", "tests", "shop.example.test", "see-it.json"), { ...test(), viewport: "desktop-hd" });
    const list = await r.call("GET", `/api/projects/${r.pid}/tests`);
    const tests = list.body.tests as TestDef[];
    assert.equal(tests.find((x) => x.file?.endsWith("see-it.json"))?.viewport, "desktop-hd");
  });
});
