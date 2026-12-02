// Action records (packages/scanner/src/tester/record.ts recordAction, act.ts takeRecord): each click, fill,
// select, press and open a test does gets what a guide needs, its element's box in the viewport's CSS
// pixels read after scroll-into-view just before the press, the page's size, address and title, and a
// masked photo in the run's folder. Proved on our own small local page (127.0.0.1): a button at a known
// box, one far down the page (scrolled to), one inside an embedded page (its box relative to the top
// page's viewport), and a password box (its box drawn, its value only ever the placeholder).
// Then a whole run with a scripted brain: the records land on the steps' actions, as result.json has them.
// And a run that types a --var value into a plain text box: no action photo shows it, read by its pixels
// (the box's crop nearer dots, an empty box or a flat mask than the value's own text, as dots.test.ts reads them).
// A record taken again for the same action (tried once more after a cookie bar was answered) keeps one photo.
// No AI, no network.
//   node --test cli/action-record.test.ts
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { act, recordValue, RULES, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { actionPhotos, boxInView, launch, record, type Recording } from "../packages/scanner/src/tester/record.ts";
import { runTest } from "../packages/scanner/src/tester/run.ts";
import type { Action, CachedAction, DecideInput, PlannedStep, TesterBrain } from "../packages/scanner/src/tester/types.ts";

const SECRET = "pw-LEAK-rec" + "ord-7Hq2zX";

describe("recordValue", () => {
  it("keeps a placeholder as written", () => {
    assert.equal(recordValue("{admin.email}", { password: false, secure: false }), "{admin.email}");
    assert.equal(recordValue("{pw}", { password: true, secure: true }), "{pw}");
  });
  it("names a password box's or a secure field's value by its kind, never the words", () => {
    assert.equal(recordValue("hunter2", { password: true, secure: false }), "{password}");
    assert.equal(recordValue("4242 4242 4242 4242", { password: false, secure: true }), "{secret}");
  });
  it("keeps plain words typed into a plain field", () => {
    assert.equal(recordValue("Groceries", { password: false, secure: false }), "Groceries");
  });
});

describe("boxInView", () => {
  const vp = { width: 1280, height: 800 };
  it("rounds to a hundredth of a pixel", () => {
    assert.deepEqual(boxInView({ x: 10.123, y: 20.456, width: 30.789, height: 40 }, vp), { x: 10.12, y: 20.46, width: 30.79, height: 40 });
  });
  it("is nothing for no box, no size, or one wholly outside the viewport", () => {
    assert.equal(boxInView(null, vp), undefined);
    assert.equal(boxInView({ x: 10, y: 10, width: 0, height: 10 }, vp), undefined);
    assert.equal(boxInView({ x: 10, y: 900, width: 10, height: 10 }, vp), undefined);
    assert.equal(boxInView({ x: -50, y: 10, width: 40, height: 10 }, vp), undefined);
  });
  it("keeps one partly in view", () => {
    assert.deepEqual(boxInView({ x: -5, y: 790, width: 20, height: 20 }, vp), { x: -5, y: 790, width: 20, height: 20 });
  });
});

describe("actionPhotos", () => {
  it("names photos by step, counted from 1 in each step, and drops one", async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-arec-names-"));
    try {
      let step = 2;
      const p = actionPhotos(d, async (f) => f, () => step);
      assert.equal(p.name(), "action-2-1.jpg");
      assert.equal(p.name(), "action-2-2.jpg");
      step = 3;
      assert.equal(p.name(), "action-3-1.jpg");
      writeFileSync(join(d, "action-3-1.jpg"), "x");
      p.drop("action-3-1.jpg");
      assert.equal(existsSync(join(d, "action-3-1.jpg")), false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  });
});

const PAGE = `<!doctype html><title>Team</title>
<style>body{margin:0} button,input,select{position:absolute;margin:0;box-sizing:border-box}</style>
<button id="invite" style="left:100px;top:50px;width:120px;height:40px" onclick="document.getElementById('said').textContent='Done'">Next</button>
<input id="pw" type="password" aria-label="Password" style="left:100px;top:120px;width:200px;height:30px">
<select aria-label="Role" style="left:100px;top:170px;width:150px;height:30px"><option>Viewer</option><option>Admin</option></select>
<iframe src="/inner" style="position:absolute;left:300px;top:250px;width:400px;height:200px;border:0"></iframe>
<p id="said" style="position:absolute;left:100px;top:220px;margin:0"></p>
<button style="left:30px;top:2000px;width:90px;height:30px">Far away</button>
<div style="height:3000px"></div>`;
// A plain text box (no "password" anywhere) that a --var value is typed into, then a press beside it.
const FORM = `<!doctype html><title>Profile</title>
<style>body{margin:0} button,input{position:absolute;margin:0;box-sizing:border-box}</style>
<input id="nick" type="text" aria-label="Nickname" style="left:100px;top:120px;width:300px;height:30px">
<button style="left:100px;top:50px;width:120px;height:40px" onclick="document.getElementById('said').textContent='Saved'">Save</button>
<p id="said" style="position:absolute;left:100px;top:220px;margin:0"></p>`;
// A button a cookie bar covers the second time the pointer reaches it (the press itself, after the trial
// that found it free and the record taken); the bar's "Reject all" takes it away.
const COOKIES = `<!doctype html><title>Shop</title>
<style>body{margin:0} button{position:absolute;margin:0;box-sizing:border-box}</style>
<button id="go" style="left:100px;top:50px;width:120px;height:40px" onclick="document.getElementById('said').textContent='Done'">Next</button>
<div id="bar" role="dialog" aria-label="Cookies" style="display:none;position:fixed;left:0;top:0;width:100%;height:200px;background:#fff">We use cookies. <button style="left:400px;top:80px" onclick="document.getElementById('bar').remove()">Reject all</button></div>
<p id="said" style="position:absolute;left:100px;top:220px;margin:0"></p>
<script>let moves=0;document.getElementById('go').addEventListener('pointermove',()=>{if(++moves===2)document.getElementById('bar').style.display='block'})</script>`;
// A last press that can't be taken back, counted in the page: a guide stops before it and never presses it.
const SEND = `<!doctype html><title>Invite</title>
<style>body{margin:0} button{position:absolute;margin:0;box-sizing:border-box}</style>
<button style="left:100px;top:50px;width:140px;height:40px" onclick="document.getElementById('said').textContent='Invite sent '+(++window.sent)">Send invite</button>
<p id="said" style="position:absolute;left:100px;top:220px;margin:0"></p><script>window.sent=0</script>`;
const INNER = `<!doctype html><title>Inner</title><style>body{margin:0}</style>
<button style="position:absolute;left:20px;top:30px;width:80px;height:24px;margin:0;box-sizing:border-box">Save</button>`;

let browser: Browser;
let server: Server;
let origin = "";
const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "cm-arec-"));
  dirs.push(d);
  return d;
};
before(async () => {
  browser = await launch();
  server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end(req.url?.startsWith("/inner") ? INNER : req.url?.startsWith("/send") ? SEND : req.url?.startsWith("/form") ? FORM : req.url?.startsWith("/cookies") ? COOKIES : PAGE);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await browser?.close();
  await new Promise<void>((r) => server?.close(() => r()));
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A fresh page on the fixture and an act context that keeps records, its photos in `dir`. */
const open = async (): Promise<{ rec: Recording; ctx: ActContext; dir: string }> => {
  const dir = tmp();
  const rec = await record(dir, browser);
  await rec.page.goto(origin);
  const mask = (s: string) => s.split(SECRET).join("{pw}");
  const ctx: ActContext = {
    page: rec.page,
    start: origin,
    allowHosts: [],
    values: { vars: { pw: SECRET }, given: "" },
    mask,
    offSite: () => undefined,
    rules: RULES,
    photos: actionPhotos(dir, (f) => rec.shot(f), () => 1),
  };
  return { rec, ctx, dir };
};
const target = (role: string, name: string, more: Partial<CachedAction & { frame: { path: string; nth: number } }> = {}) => ({ role, name, nth: 0, of: 1, ...more });
const done = <T extends Awaited<ReturnType<typeof act>>>(o: T) => {
  assert.ok("done" in o, JSON.stringify(o));
  return o as Extract<T, { done: unknown }>;
};

describe("an action's record", () => {
  it("a click: the button's known box, the page's size, address and title, and a photo", async () => {
    const { rec, ctx, dir } = await open();
    try {
      const out = done(await act(ctx, { type: "click", target: target("button", "Next") }));
      assert.deepEqual(out.record?.box, { x: 100, y: 50, width: 120, height: 40 });
      assert.deepEqual(out.record?.target, { role: "button", name: "Next" });
      assert.equal(out.record?.kind, "click");
      assert.deepEqual(out.record?.viewport, { width: 1280, height: 800 });
      assert.equal(out.record?.url, `${origin}/`);
      assert.equal(out.record?.title, "Team");
      assert.equal(out.record?.shot, "action-1-1.jpg");
      assert.ok(existsSync(join(dir, "action-1-1.jpg")));
    } finally {
      await rec.finish();
    }
  });

  it("a button far down the page: its box after scroll-into-view, inside the viewport", async () => {
    const { rec, ctx } = await open();
    try {
      const out = done(await act(ctx, { type: "click", target: target("button", "Far away") }));
      const box = out.record?.box;
      assert.ok(box, JSON.stringify(out.record));
      const scrolled = await rec.page.evaluate(() => scrollY);
      assert.ok(scrolled > 0, "the page was scrolled");
      assert.ok(box.y >= 0 && box.y + box.height <= 800, JSON.stringify(box));
      assert.equal(Math.round(box.y + scrolled), 2000);
      assert.deepEqual({ x: box.x, width: box.width, height: box.height }, { x: 30, width: 90, height: 30 });
    } finally {
      await rec.finish();
    }
  });

  it("a button inside an embedded page: its box relative to the top page's viewport", async () => {
    const { rec, ctx } = await open();
    try {
      await rec.page.frameLocator("iframe").getByRole("button", { name: "Save" }).waitFor();
      const out = done(await act(ctx, { type: "click", target: target("button", "Save", { frame: { path: "/inner", nth: 0 } }) }));
      assert.deepEqual(out.record?.box, { x: 320, y: 280, width: 80, height: 24 });
    } finally {
      await rec.finish();
    }
  });

  it("a password box: its box drawn, its value only the placeholder, never the secret", async () => {
    const { rec, ctx } = await open();
    try {
      const out = done(await act(ctx, { type: "fill", target: target("textbox", "Password"), value: "{pw}" }));
      assert.equal(await rec.page.locator("#pw").inputValue(), SECRET, "the value was typed");
      assert.equal(out.record?.kind, "fill");
      assert.equal(out.record?.value, "{pw}");
      assert.deepEqual(out.record?.box, { x: 100, y: 120, width: 200, height: 30 });
      assert.ok(!JSON.stringify(out).includes(SECRET));
    } finally {
      await rec.finish();
    }
  });

  it("a select: the option chosen, and the box", async () => {
    const { rec, ctx } = await open();
    try {
      const out = done(await act(ctx, { type: "select", target: target("combobox", "Role"), value: "Admin" }));
      assert.equal(out.record?.kind, "select");
      assert.equal(out.record?.value, "Admin");
      assert.deepEqual(out.record?.box, { x: 100, y: 170, width: 150, height: 30 });
    } finally {
      await rec.finish();
    }
  });

  it("a key: the key, and the box of what has focus", async () => {
    const { rec, ctx } = await open();
    try {
      await rec.page.locator("#pw").focus();
      const out = done(await act(ctx, { type: "press", key: "Tab" }));
      assert.equal(out.record?.kind, "press");
      assert.equal(out.record?.value, "Tab");
      assert.deepEqual(out.record?.box, { x: 100, y: 120, width: 200, height: 30 });
    } finally {
      await rec.finish();
    }
  });

  it("an open: the page opened, with no target, a token in its address dropped", async () => {
    const { rec, ctx } = await open();
    try {
      const out = done(await act(ctx, { type: "navigate", url: `${origin}/inner?token=abc123` }));
      assert.equal(out.record?.kind, "open");
      assert.equal(out.record?.target, undefined);
      assert.equal(out.record?.box, undefined);
      assert.equal(out.record?.url, `${origin}/inner`);
      assert.equal(out.record?.title, "Inner");
    } finally {
      await rec.finish();
    }
  });

  it("no records when the run keeps none", async () => {
    const { rec, ctx } = await open();
    try {
      delete ctx.photos;
      const out = done(await act(ctx, { type: "click", target: target("button", "Next") }));
      assert.equal(out.record, undefined);
    } finally {
      await rec.finish();
    }
  });
});

const refOf = (snapshot: string, role: string, name: string) => {
  const m = new RegExp(`\\[(e\\d+)\\] ${role} "${name}`).exec(snapshot);
  if (!m) throw new Error(`no ${role} ${name} in:\n${snapshot.slice(0, 1500)}`);
  return m[1]!;
};

describe("a run's records", () => {
  it("land on the steps' actions as result.json has them, each photo in the run's folder, no secret anywhere", async () => {
    const PLAN: PlannedStep[] = [{ title: "Next", intent: "Type the password {pw} into Password and press Next.", check: { kind: "text_visible", text: "Done" } }];
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Password"), value: "{pw}" }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Next") }),
      () => ({ type: "done" }) as Action,
    ];
    const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return moves.shift()!(i); } };
    const d = tmp();
    const { result } = await runTest({ goal: "Type the password {pw} and press Next", url: origin, dir: d, browser, brain, vars: { pw: SECRET }, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
    const acts = result.steps[0]!.actions.filter((a) => a.record);
    assert.equal(acts.length, 2, JSON.stringify(result.steps[0]!.actions, null, 1));
    const [fill, click] = acts.map((a) => a.record!);
    assert.equal(fill!.kind, "fill");
    assert.equal(fill!.value, "{pw}");
    assert.deepEqual(fill!.box, { x: 100, y: 120, width: 200, height: 30 });
    assert.equal(click!.kind, "click");
    assert.deepEqual(click!.box, { x: 100, y: 50, width: 120, height: 40 });
    for (const r of [fill!, click!]) assert.ok(r.shot && existsSync(join(d, r.shot)), JSON.stringify(r));
    assert.ok(!JSON.stringify(result).includes(SECRET));
  });
});

describe("a record taken again for the same action", () => {
  it("after a cookie bar covered the press and was answered: one photo kept, the earlier one gone", async () => {
    const { rec, ctx, dir } = await open();
    try {
      await rec.page.goto(`${origin}/cookies`);
      const out = done(await act(ctx, { type: "click", target: target("button", "Next") }));
      assert.match(out.note ?? "", /cookie bar "no"/);
      assert.equal(await rec.page.locator("#said").textContent(), "Done");
      const shots = readdirSync(dir).filter((f) => /^action-/.test(f));
      assert.deepEqual(shots, [out.record?.shot], `photos: ${shots.join(", ")}`);
    } finally {
      await rec.finish();
    }
  });
});

const NICK = "Wq7LEAKnick93Zp";

/**
 * Runs in a page: each crop (inset 4 px) of a photo set against the same box rendered apart with the value
 * as text, as dots and empty, and a flat box (the photo's mask). "text" when the crop is nearest the
 * value's own text (dots.test.ts classify).
 */
async function boxLooks(px: Page, img: string, rect: [number, number, number, number], value: string): Promise<{ cls: string; dText: number; dDots: number }> {
  return px.evaluate(async ([src, [x, y, w, h], v]) => {
    const decode = async (s: string) => {
      const i = new Image();
      i.src = s;
      await i.decode();
      return i;
    };
    const cropOf = (im: HTMLImageElement, sx: number, sy: number) => {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(im, sx, sy, w, h, 0, 0, w, h);
      return g.getImageData(4, 4, w - 8, h - 8);
    };
    const ref = async (mode: "text" | "dots" | "empty") => {
      const input = document.createElement("input");
      input.value = mode === "empty" ? "" : v;
      input.setAttribute("style", `position:absolute;left:0;top:0;width:${w}px;height:${h}px;box-sizing:border-box;-webkit-text-security:${mode === "dots" ? "disc" : "none"}`);
      document.body.style.margin = "0";
      document.body.replaceChildren(input);
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const shot = await (window as unknown as { __shot: (w: number, h: number) => Promise<string> }).__shot(w, h);
      return cropOf(await decode(`data:image/png;base64,${shot}`), 0, 0);
    };
    const gray = (d: Uint8ClampedArray, k: number) => 0.299 * d[k]! + 0.587 * d[k + 1]! + 0.114 * d[k + 2]!;
    const dist = (a: ImageData, b: ImageData) => {
      let s = 0;
      for (let k = 0; k < a.data.length; k += 4) s += Math.abs(gray(a.data, k) - gray(b.data, k));
      return s / (a.data.length / 4);
    };
    const crop = cropOf(await decode(src), x, y);
    let mean = 0;
    for (let k = 0; k < crop.data.length; k += 4) mean += gray(crop.data, k);
    mean /= crop.data.length / 4;
    let spread = 0;
    for (let k = 0; k < crop.data.length; k += 4) spread += Math.abs(gray(crop.data, k) - mean);
    spread /= crop.data.length / 4;
    const dText = dist(crop, await ref("text"));
    const dDots = dist(crop, await ref("dots"));
    const dEmpty = dist(crop, await ref("empty"));
    const best = Math.min(dText, dDots, dEmpty);
    return { cls: spread < 6 ? "flat" : best === dText && dText < dDots ? "text" : best === dDots ? "dots" : "empty", dText, dDots };
  }, [img, rect, value] as const);
}

describe("a run that types a --var value into a plain text box", () => {
  it("no action photo shows the value: the box's pixels are never its text", async () => {
    const BOX: [number, number, number, number] = [100, 120, 300, 30];
    const px = await browser.newPage();
    try {
      await px.exposeBinding("__shot", async (src, w: number, h: number) => (await src.page.screenshot({ clip: { x: 0, y: 0, width: w, height: h } })).toString("base64"));
      await px.setViewportSize({ width: 1280, height: 800 });
      // Control: the box's own text, photographed with nothing masking it, reads as text.
      const ctl = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await ctl.goto(`${origin}/form`);
        await ctl.locator("#nick").fill(NICK);
        const raw = `data:image/jpeg;base64,${(await ctl.screenshot({ type: "jpeg", quality: 60 })).toString("base64")}`;
        assert.equal((await boxLooks(px, raw, BOX, NICK)).cls, "text", "the pixel check can tell the value's text");
      } finally {
        await ctl.close();
      }
      const PLAN: PlannedStep[] = [{ title: "Save", intent: "Type {nick} into Nickname and press Save.", check: { kind: "text_visible", text: "Saved" } }];
      const moves: ((i: DecideInput) => Action)[] = [
        (i) => ({ type: "fill", ref: refOf(i.snapshot, "textbox", "Nickname"), value: "{nick}" }),
        (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Save") }),
        () => ({ type: "done" }) as Action,
      ];
      const brain: TesterBrain = { async plan() { return PLAN; }, async decide(i) { return moves.shift()!(i); } };
      const d = tmp();
      const { result } = await runTest({ goal: "Type {nick} into Nickname and press Save", url: `${origin}/form`, dir: d, browser, brain, vars: { nick: NICK }, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
      const records = result.steps[0]!.actions.flatMap((a) => (a.record ? [a.record] : []));
      const click = records.find((r) => r.kind === "click");
      assert.ok(click?.shot && existsSync(join(d, click.shot)), JSON.stringify(records));
      const photos = readdirSync(d).filter((f) => /^action-[\d-]+\.jpg$/.test(f));
      assert.ok(photos.includes(click.shot), photos.join(", "));
      for (const p of photos) {
        const got = await boxLooks(px, `data:image/jpeg;base64,${readFileSync(join(d, p)).toString("base64")}`, BOX, NICK);
        assert.notEqual(got.cls, "text", `${p}: the box looked like the value's own text (dText ${got.dText.toFixed(1)}, dDots ${got.dDots.toFixed(1)})`);
      }
      assert.ok(!JSON.stringify(result).includes(NICK));
    } finally {
      await px.close();
    }
  });
});

describe("a guide's last press: never made", () => {
  const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: number }).sent);
  it("is refused, its record kept", async () => {
    const { rec, ctx } = await open();
    try {
      await rec.page.goto(`${origin}/send`);
      ctx.stopShown = true;
      const out = await act(ctx, { type: "click", target: target("button", "Send invite") });
      assert.ok("blocked" in out && out.record, JSON.stringify(out));
      assert.equal(await sent(rec.page), 0);
    } finally {
      await rec.finish();
    }
  });
  // A whole guide run signed in as a test account (an account's values, as --as gives them): "Send invite" is never pressed.
  const PLAN: PlannedStep[] = [{ title: "Send the invite", intent: "Press Send invite", check: { kind: "text_visible", text: "Invite sent" } }];
  const twice = (): TesterBrain => {
    const moves: ((i: DecideInput) => Action)[] = [
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Send invite") }),
      (i) => ({ type: "click", ref: refOf(i.snapshot, "button", "Send invite") }),
      () => ({ type: "done" }) as Action,
    ];
    return { async plan() { return PLAN; }, async decide(i) { return (moves.shift() ?? (() => ({ type: "done" }) as Action))(i); } };
  };
  const account = { names: () => ["admin.email"], has: (n: string) => n === "admin.email", get: (n: string) => (n === "admin.email" ? "admin@example.test" : undefined) };
  it("signed in as a test account: still never pressed", async () => {
    const { result } = await runTest({ goal: "Send the invite", url: `${origin}/send`, dir: tmp(), browser, brain: twice(), guide: true, secrets: account, checkWaitMs: 800, noReloadCheck: true, on: () => {} });
    const clicks = result.steps.flatMap((s) => s.actions).filter((a) => /Send invite/.test(a.label));
    assert.ok(clicks.length > 0 && clicks.every((a) => a.blocked || a.error), JSON.stringify(result.steps, null, 1));
    assert.notEqual(result.verdict, "pass");
  });
});
