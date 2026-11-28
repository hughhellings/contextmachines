// The app's "run saved tests" and a saved test whose Goal line was reworded in its file (testid.ts): it
// couldn't run, said why, and no browser is started for it. No AI, no browser, no site.
//   node --test cli/testid-app.test.ts
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { writeSaved } from "../packages/scanner/src/tester/cache.ts";
import { cardByCode, CARD_RULES_VERSION } from "../packages/scanner/src/tester/goalspec.ts";
import type { CachedAction, Check } from "../packages/scanner/src/tester/types.ts";
import { fileStore, secretsPathFor } from "./accounts.ts";
import { startUi, type UiServer } from "./ui-server.ts";

const URL_ = "http://127.0.0.1:9/contact";
const GOAL = 'fill the contact form and send it, it says "Thanks, we got your message"';
const dirs: string[] = [];
const servers: UiServer[] = [];
after(async () => {
  for (const ui of servers) await ui.close().catch(() => {});
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

function post(ui: UiServer, path: string, body: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: ui.port, method: "POST", path, headers: { host: `127.0.0.1:${ui.port}`, "content-type": "application/json", "x-cm-token": ui.token } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode ?? 0));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

/** The event stream until one matches. */
function until(ui: UiServer, want: (e: Record<string, unknown>) => boolean): { seen: Record<string, unknown>[]; done: Promise<Record<string, unknown>>; close: () => void } {
  const seen: Record<string, unknown>[] = [];
  let close = () => {};
  const done = new Promise<Record<string, unknown>>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: ui.port, path: `/events?t=${ui.token}`, headers: { host: `127.0.0.1:${ui.port}` } }, (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => {
        buf += c;
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i).split("\n").find((l) => l.startsWith("data: "));
          buf = buf.slice(i + 2);
          if (!line) continue;
          const e = JSON.parse(line.slice(6)) as Record<string, unknown>;
          seen.push(e);
          if (want(e)) resolve(e);
        }
      });
    });
    req.on("error", reject);
    req.end();
    close = () => req.destroy();
  });
  return { seen, done, close };
}

describe("the app runs no saved test whose Goal line was reworded to check less", () => {
  it("run-saved says it couldn't run, and starts no browser for it", async () => {
    const d = mkdtempSync(join(tmpdir(), "cm-testid-app-"));
    dirs.push(d);
    const outDir = join(d, "cm");
    const testsDir = join(outDir, "tests");
    const file = join(testsDir, "127.0.0.1-9", "contact.json");
    const steps = [{ title: "Send", intent: "press the Send button", check: { kind: "text_visible", text: "Thanks, we got your message" } as Check, actions: [{ type: "click", target: { role: "button", name: "Send", nth: 0 } } as CachedAction] }];
    writeSaved(file, { rules: 2, goal: GOAL, url: URL_, steps, goalCard: cardByCode(GOAL, "127.0.0.1:9"), goalCardRules: CARD_RULES_VERSION });
    const data = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    data.goal = 'fill the contact form and send it, it says "Thanks"';
    writeFileSync(file, JSON.stringify(data, null, 2));
    let launched = 0;
    const ui = await startUi({ outDir, testsDir, ai: undefined, vars: {}, mask: (s) => s, allowHosts: [], headed: false, maxActions: 5, checkWaitMs: 100, projectDir: d, store: fileStore(secretsPathFor(outDir)), env: {}, launch: async () => ((launched++, Promise.reject(new Error("no browser in this test")))) });
    servers.push(ui);
    const ev = until(ui, (e) => e.type === "jobEnd" || e.type === "error");
    try {
      assert.equal(await post(ui, "/api/run-saved", {}), 202);
      await ev.done;
      const couldnt = ev.seen.find((e) => e.type === "couldnt");
      assert.ok(couldnt, JSON.stringify(ev.seen.map((e) => e.type)));
      assert.match(String(couldnt.words), /reworded in the file.*no longer says/s);
      assert.equal(launched, 0);
    } finally {
      ev.close();
    }
  });
});
