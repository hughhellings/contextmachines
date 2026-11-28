/**
 * Where a run keeps its runs, videos and saved tests when no --out is given. Inside a project (this
 * folder or one above it has contextmachines.config.json, a contextmachines/ folder, a package.json or a
 * .git): its own contextmachines/ folder, beside the code it tests. Anywhere else (trying a public site
 * from the home folder or the Desktop): one tidy place, ~/.contextmachines, so no stray folders appear.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const MARKS = ["contextmachines.config.json", "contextmachines", "package.json", ".git"];

/** Whether `dir` or a folder above it (below the home folder) is a project. */
export function inProject(dir: string, home = homedir()): boolean {
  let at = resolve(dir);
  const top = resolve(home);
  for (;;) {
    if (at === top || at === dirname(at)) return false;
    if (MARKS.some((m) => existsSync(join(at, m)))) return true;
    at = dirname(at);
  }
}

/** The folder runs go to when no --out is given. */
export function defaultOut(cwd = process.cwd(), home = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const here = resolve(cwd, "contextmachines");
  // CI, and a folder outside the home folder (a temp or build folder): where it runs, as ever.
  const under = resolve(cwd) === resolve(home) || resolve(cwd).startsWith(`${resolve(home)}/`);
  if (env.CI || !under) return here;
  return inProject(cwd, home) ? here : join(home, ".contextmachines");
}
