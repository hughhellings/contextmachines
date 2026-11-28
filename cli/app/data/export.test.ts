/** Export: a zip that opens offline, with no session or config, leak-checked, owner-only. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { leakHits } from "../../leak.ts";
import { exportRun, zip } from "./export.ts";
import { cleanup, result, tmp, unzip, writeRunDir } from "./fixtures.ts";
import { DataError } from "./util.ts";

// Made-up fixture values, joined at run time so a secret scanner can't mistake them for real keys.
const LEAK_PW = ["pw", "LEAK", "7f3a9c2e"].join("-");

after(cleanup);

describe("export", () => {
  it("holds the report, result, video and photos; no dot files, folders, sessions or config", () => {
    const projectDir = tmp();
    const runDir = writeRunDir(projectDir, "a", "20261117-100000", result({ video: "video.webm" }), {
      meta: { source: "manual" },
      files: { "report.html": "<html><video src=\"video.webm\"></video><img src=\"step-1.jpg\"></html>", "video.webm": Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 1, 2, 3]), "step-1.jpg": Buffer.alloc(2000, 7), ".hidden.json": "{}", "session.json": "{\"cookies\":[]}", "storage-state.json": "{}", "contextmachines.config.json": "{}", "notes.txt": "x" },
    });
    mkdirSync(join(runDir, ".auth"));
    writeFileSync(join(runDir, ".auth", "localhost.json"), "{\"cookies\":[{\"value\":\"s3cr3t\"}]}");
    const file = exportRun(runDir, join(tmp(), "exports"), { name: "Log in / and see" });
    assert.match(file, /Log-in-and-see-\d{8}-\d{6}\.zip$/);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    const files = unzip(readFileSync(file));
    assert.deepEqual([...files.keys()].sort(), ["app-run.json", "report.html", "result.json", "step-1.jpg", "video.webm"]);
    assert.deepEqual(files.get("video.webm"), readFileSync(join(runDir, "video.webm")));
    assert.deepEqual(files.get("step-1.jpg"), readFileSync(join(runDir, "step-1.jpg")));
    assert.equal(files.get("report.html")!.toString(), readFileSync(join(runDir, "report.html"), "utf8"));
  });

  it("refuses when a known secret is in a file, names it but never says it, and writes nothing", () => {
    const projectDir = tmp();
    const runDir = writeRunDir(projectDir, "a", "20261117-100000", result(), { files: { "report.html": `typed ${LEAK_PW} here` } });
    const out = join(tmp(), "exports");
    assert.throws(
      () => exportRun(runDir, out, { name: "x", secrets: { "admin.password": LEAK_PW } }),
      (e: unknown) => e instanceof DataError && e.status === 409 && e.message.includes("admin.password") && e.message.includes("report.html") && !e.message.includes("pw-LEAK"),
    );
    assert.equal(statSync(out, { throwIfNoEntry: false }), undefined);
  });

  it("an unzipped clean export passes the leak check", () => {
    const secrets = { "admin.password": LEAK_PW, "admin.username": "admin+cm@example.test" };
    const runDir = writeRunDir(tmp(), "a", "20261117-100000", result(), { files: { "report.html": "<p>Signed in as {admin.username}</p>" } });
    const files = unzip(readFileSync(exportRun(runDir, join(tmp(), "e"), { name: "x", secrets })));
    assert.deepEqual(leakHits(secrets, [...files].map(([where, data]) => ({ where, text: data.toString("latin1") }))), []);
  });

  it("writes a zip that a standard reader opens (crc and sizes right)", () => {
    const data = Buffer.from("hello hello hello hello");
    const z = zip([{ name: "a.txt", data }, { name: "b.bin", data: Buffer.from([1, 2, 3]) }]);
    const back = unzip(z);
    assert.deepEqual(back.get("a.txt"), data);
    assert.deepEqual(back.get("b.bin"), Buffer.from([1, 2, 3]));
    assert.equal(z.readUInt32LE(0), 0x04034b50);
    // The system's own unzip, when there is one, tests it too.
    const path = join(tmp(), "t.zip");
    writeFileSync(path, z);
    const r = spawnSync("unzip", ["-t", path], { encoding: "utf8" });
    if (!r.error) assert.equal(r.status, 0, r.stdout + r.stderr);
  });
});
