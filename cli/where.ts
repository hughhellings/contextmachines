/**
 * Where a run keeps its runs, videos and saved tests when no --out is given. Inside a project (this
 * folder or one above it has contextmachines.config.json, a contextmachines/ folder, a package.json or a
 * .git): its own contextmachines/ folder, beside the code it tests. Anywhere else (trying a public site
 * from the home folder or the Desktop): one tidy place, ~/.contextmachines, so no stray folders appear.
 */
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path, { dirname, join, relative, resolve } from "node:path";

const MARKS = ["contextmachines.config.json", "contextmachines", "package.json", ".git"];

/** Whether `dir` or a folder above it (below the home folder) is a project. */
export function inProject(dir: string, home = homedir()): boolean {
  let at = resolve(dir);
  const top = resolve(home);
  for (;;) {
    if (relative(top, at) === "" || at === dirname(at)) return false;
    if (MARKS.some((m) => existsSync(join(at, m)))) return true;
    at = dirname(at);
  }
}

/** Whether `dir` is the home folder or a folder inside it, on any OS ("\\" and any case on Windows). */
export function underHome(dir: string, home: string, p: typeof path = path): boolean {
  const rel = p.relative(p.resolve(home), p.resolve(dir));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel));
}

/**
 * A path as it's shown: relative to `cwd` when inside it, with "/" between its folders on every OS (as it's typed,
 * and as a guide written on Windows names its files elsewhere); else the whole path, as it is.
 */
export function nearPath(file: string, cwd: string, p: typeof path = path): string {
  const rel = p.relative(cwd, file);
  return rel && rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel) ? rel.split(p.sep).join("/") : file;
}

/** A folder as the person knows it: the home folder, or a folder in it, as ~ (matched as underHome does, any case on Windows). */
export function homeShort(dir: string, home: string, p: typeof path = path): string {
  if (!home || !underHome(dir, home, p)) return dir;
  const rel = p.relative(p.resolve(home), p.resolve(dir));
  return rel ? `~${p.sep}${rel}` : "~";
}

/** The folder runs go to when no --out is given. */
export function defaultOut(cwd = process.cwd(), home = homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const here = resolve(cwd, "contextmachines");
  // CI, and a folder outside the home folder (a temp or build folder): where it runs, as ever.
  const under = underHome(cwd, home);
  if (env.CI || !under) return here;
  return inProject(cwd, home) ? here : join(home, ".contextmachines");
}
