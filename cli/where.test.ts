// Runs go beside a project's code inside a project, and to ~/.contextmachines when just trying a site.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix, resolve, win32 } from "node:path";
import { after, describe, it } from "node:test";
import { defaultOut, homeShort, inProject, nearPath, underHome } from "./where.ts";
import { sessionKeptNote } from "./test-command.ts";

const home = mkdtempSync(join(tmpdir(), "cm-where-"));
after(() => rmSync(home, { recursive: true, force: true }));
const dir = (...p: string[]) => { const d = join(home, ...p); mkdirSync(d, { recursive: true }); return d; };

describe("where runs are kept", () => {
  it("in the home folder or a plain folder under it: ~/.contextmachines", () => {
    assert.equal(defaultOut(home, home, {}), join(home, ".contextmachines"));
    assert.equal(defaultOut(dir("Desktop"), home, {}), join(home, ".contextmachines"));
  });
  it("inside a project (package.json, .git, a contextmachines folder or config, here or above): its own folder", () => {
    const app = dir("code", "shop");
    writeFileSync(join(app, "package.json"), "{}");
    const deep = dir("code", "shop", "src", "pages");
    assert.equal(inProject(deep, home), true);
    assert.equal(defaultOut(deep, home, {}), join(deep, "contextmachines"));
    const tried = dir("tries");
    mkdirSync(join(tried, "contextmachines"));
    assert.equal(defaultOut(tried, home, {}), join(tried, "contextmachines"));
  });
  it("CI and folders outside the home folder keep the folder where it runs", () => {
    assert.equal(defaultOut(dir("plain"), home, { CI: "true" }), join(home, "plain", "contextmachines"));
    const outside = resolve("/opt/build"); // D:\opt\build on Windows: still a folder outside home
    assert.equal(defaultOut(outside, home, {}), join(outside, "contextmachines"));
  });
  it("knows a folder under home the Windows way too: backslashes, any case, not a look-alike sibling", () => {
    const h = "C:\\Users\\runner";
    assert.equal(underHome("C:\\Users\\runner", h, win32), true);
    assert.equal(underHome("C:\\Users\\runner\\Desktop", h, win32), true);
    assert.equal(underHome("c:\\users\\RUNNER\\Desktop", h, win32), true);
    assert.equal(underHome("C:\\Users\\runner\\..foo", h, win32), true);
    assert.equal(underHome("C:\\Users\\runner2\\Desktop", h, win32), false);
    assert.equal(underHome("D:\\opt\\build", h, win32), false);
    assert.equal(underHome("C:\\Users", h, win32), false);
  });
  it("shows the home folder as ~ on any OS, as underHome tells it (any case on Windows), and never a look-alike sibling", () => {
    assert.equal(homeShort("/home/ann", "/home/ann", posix), "~");
    assert.equal(homeShort("/home/ann/.contextmachines", "/home/ann", posix), "~/.contextmachines");
    assert.equal(homeShort("/home/ann2/x", "/home/ann", posix), "/home/ann2/x");
    assert.equal(homeShort("/opt/build", "/home/ann", posix), "/opt/build");
    const h = "C:\\Users\\runner";
    assert.equal(homeShort("c:\\users\\RUNNER\\.contextmachines", h, win32), "~\\.contextmachines");
    assert.equal(homeShort("C:\\Users\\runner2\\x", h, win32), "C:\\Users\\runner2\\x");
    assert.equal(homeShort("D:\\proj", h, win32), "D:\\proj");
  });
});

describe("a path as it's shown", () => {
  it("relative to here, with / between its folders on any OS (Windows too); a path outside it whole", () => {
    assert.equal(nearPath("/w/contextmachines/guides/a/guide.html", "/w", posix), "contextmachines/guides/a/guide.html");
    assert.equal(nearPath("D:\\w\\contextmachines\\guides\\127.0.0.1-5000\\show-the-team\\guide.html", "D:\\w", win32), "contextmachines/guides/127.0.0.1-5000/show-the-team/guide.html");
    assert.equal(nearPath("d:\\W\\docs\\guides\\show-the-team", "D:\\w", win32), "docs/guides/show-the-team", "any case on Windows");
    assert.equal(nearPath("D:\\w\\g\\guide.md", "D:\\w", win32), "g/guide.md");
  });
  it("outside here, a look-alike sibling, another drive, here itself: the whole path, as it is", () => {
    assert.equal(nearPath("/wx/r.html", "/w", posix), "/wx/r.html");
    assert.equal(nearPath("/r.html", "/w", posix), "/r.html");
    assert.equal(nearPath("/w", "/w", posix), "/w");
    assert.equal(nearPath("D:\\wx\\r.html", "D:\\w", win32), "D:\\wx\\r.html");
    assert.equal(nearPath("C:\\Users\\runner\\r.html", "D:\\w", win32), "C:\\Users\\runner\\r.html");
    assert.equal(nearPath("D:\\w", "D:\\w", win32), "D:\\w");
  });
  it("a folder whose name starts with two dots is inside, not above", () => {
    assert.equal(nearPath("D:\\w\\..cache\\r.html", "D:\\w", win32), "..cache/r.html");
  });
});

describe("what a saved session's line says about who can read it", () => {
  it("owner-only where files have modes; on Windows, which has none, it never claims it", () => {
    assert.equal(sessionKeptNote("darwin"), "git-ignored, only you can read it");
    assert.equal(sessionKeptNote("linux"), "git-ignored, only you can read it");
    assert.doesNotMatch(sessionKeptNote("win32"), /only you/);
    assert.match(sessionKeptNote("win32"), /git-ignored/);
  });
});
