// Runs go beside a project's code inside a project, and to ~/.contextmachines when just trying a site.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { defaultOut, inProject } from "./where.ts";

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
    assert.equal(defaultOut("/opt/build", home, {}), "/opt/build/contextmachines");
  });
});
