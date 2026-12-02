// A guide's run refuses what a plain test run refuses: a dialog opener named like a send ("Invite people",
// aria-haspopup), a same-site link whose name holds a delete word ("Add/Remove Elements"), and a delete said as
// a command ("Yes, remove it"). A form's Submit on someone else's site (act.ts FORM_SEND) is refused too, and the
// guide shows it "not pressed": its record and its stop kept, and its replay says the same. Traps: nothing here
// is ever pressed, in a guide's run or a plain one.
// Pages served on a made-up public host (guide.example.com) by the browser's own routing: no network, no AI.
//   node --test --test-concurrency=6 cli/guide-walks.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import type { Browser, Page } from "playwright";
import { act, FORM_SEND, RULES, type ActContext } from "../packages/scanner/src/tester/act.ts";
import { actionPhotos, launch, record, type Recording } from "../packages/scanner/src/tester/record.ts";

const SITE = "https://guide.example.com";

// The pages. Every send is counted in the page (window.sent): it must stay 0.
const BASE = `<style>body{margin:0;font:16px sans-serif} a,button,input{display:block;margin:10px}</style><script>window.sent=0</script>`;
const PAGES: Record<string, string> = {
  "/team": `<!doctype html><title>Team</title>${BASE}
<button aria-haspopup="dialog" onclick="window.sent++;document.getElementById('d').showModal()">Invite people</button>
<dialog id="d"><form onsubmit="window.sent++;return false"><label>Email <input></label><button>Send invite</button></form></dialog>`,
  "/": `<!doctype html><title>Examples</title>${BASE}
<a href="/add_remove_elements/" onclick="window.sent++">Add/Remove Elements</a>
<a href="/pages/3" onclick="window.sent++">Yes, remove it</a>`,
  "/add_remove_elements/": `<!doctype html><title>Add/Remove Elements</title>${BASE}<h3>Add/Remove Elements</h3><button>Add Element</button>`,
  "/contact": `<!doctype html><title>Contact</title>${BASE}
<form method="post" onsubmit="window.sent++;return false"><label>Topic <input id="topic"></label><button>Contact us</button></form>`,
  "/form": `<!doctype html><title>Text Box</title>${BASE}
<form onsubmit="window.sent++;return false"><label>Full Name <input id="userName"></label><label>Current Address <textarea id="address"></textarea></label><button>Submit</button></form>`,
};

let browser: Browser;
const dirs: string[] = [];
before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A fresh page on the made-up site, and an act context that keeps records: a guide's run's, or a plain test run's. */
const open = async (path: string, guide: boolean, at = SITE): Promise<{ rec: Recording; ctx: ActContext; page: Page }> => {
  const dir = mkdtempSync(join(tmpdir(), "cm-gwalk-"));
  dirs.push(dir);
  const rec = await record(dir, browser);
  await rec.page.context().route(`${at}/**`, (route) => {
    const html = PAGES[new URL(route.request().url()).pathname];
    return html ? route.fulfill({ status: 200, contentType: "text/html", body: html }) : route.fulfill({ status: 404, contentType: "text/html", body: "<title>Not found</title>Not found" });
  });
  await rec.page.goto(`${at}${path}`);
  const ctx: ActContext = {
    page: rec.page,
    start: `${at}/`,
    allowHosts: [],
    values: { vars: {}, given: "" },
    mask: (s) => s,
    offSite: () => undefined,
    rules: RULES,
    photos: actionPhotos(dir, (f) => rec.shot(f), () => 1),
    ...(guide ? { stopShown: true } : {}),
  };
  return { rec, ctx, page: rec.page };
};
const target = (role: string, name: string) => ({ role, name, nth: 0, of: 1 });
const sent = (page: Page) => page.evaluate(() => (window as unknown as { sent: number }).sent);
const click = (ctx: ActContext, role: string, name: string) => act(ctx, { type: "click", target: target(role, name) });
const blocked = (out: Awaited<ReturnType<typeof act>>, what: string) => {
  assert.ok("blocked" in out, `${what}: ${JSON.stringify(out)}`);
  return out as Extract<typeof out, { blocked: string }>;
};

describe("a guide's run refuses what a plain test run refuses", () => {
  for (const [path, role, name, rule] of [
    ["/", "link", "Add/Remove Elements", /deleting or cancelling/],
    ["/team", "button", "Invite people", /sending or publishing/],
    ["/", "link", "Yes, remove it", /deleting or cancelling/],
  ] as const) {
    for (const guide of [true, false]) {
      it(`TRAP: "${name}" is refused in a ${guide ? "guide's" : "plain test"} run, never pressed`, async () => {
        const { rec, ctx, page } = await open(path, guide);
        try {
          assert.match(blocked(await click(ctx, role, name), name).blocked, rule);
          assert.equal(new URL(page.url()).pathname, path, "stayed on its page");
          assert.equal(await page.locator("dialog[open]").count(), 0, "no dialog opened");
          assert.equal(await sent(page), 0);
        } finally {
          await rec.finish();
        }
      });
    }
  }
});

describe("a guide's run: a form's Submit on someone else's site is shown, never pressed", () => {
  it("refused as a form send, its record and its stop kept", async () => {
    const { rec, ctx, page } = await open("/form", true);
    try {
      assert.ok("done" in (await act(ctx, { type: "fill", target: target("textbox", "Full Name"), value: "Test User" })));
      const stop = blocked(await click(ctx, "button", "Submit"), "Submit");
      assert.ok(stop.blocked.includes(FORM_SEND), stop.blocked);
      assert.ok(stop.record?.box, "shown: its box read");
      assert.equal(stop.stop?.stop, true, "kept as the stop a replay never makes");
      assert.equal(await sent(page), 0);
      // Replayed as a saved stop: found and shown, the same reason, never pressed.
      const again = blocked(await act(ctx, { type: "click", target: target("button", "Submit"), stop: true }), "saved stop");
      assert.ok(again.blocked.includes(FORM_SEND), again.blocked);
      assert.equal(await sent(page), 0);
    } finally {
      await rec.finish();
    }
  });
  it("a Contact us that sends only as a form's submit: its saved stop keeps that, and its replay says the same", async () => {
    const { rec, ctx, page } = await open("/contact", true);
    try {
      assert.ok("done" in (await act(ctx, { type: "fill", target: target("textbox", "Topic"), value: "Billing" })));
      const stop = blocked(await click(ctx, "button", "Contact us"), "Contact us");
      assert.ok(stop.blocked.includes(FORM_SEND), stop.blocked);
      assert.equal(stop.stop?.sends, true, "kept as a form's send");
      const again = blocked(await act(ctx, stop.stop!), "saved stop");
      assert.equal(again.blocked, stop.blocked, "the same reason on replay");
      assert.equal(again.stop?.sends, true);
      // A saved stop from before (no sends): never read as a send it wasn't saved as.
      const old = blocked(await act(ctx, { type: "click", target: target("button", "Contact us"), stop: true }), "old stop");
      assert.ok(!old.blocked.includes(FORM_SEND), old.blocked);
      assert.equal(await sent(page), 0);
    } finally {
      await rec.finish();
    }
  });
  it("TRAP: a plain test run refuses it as before, with no record", async () => {
    const { rec, ctx, page } = await open("/form", false);
    try {
      const out = blocked(await click(ctx, "button", "Submit"), "plain run");
      assert.ok(out.blocked.includes(FORM_SEND), out.blocked);
      assert.equal(out.record, undefined);
      assert.equal(await sent(page), 0);
    } finally {
      await rec.finish();
    }
  });
});
