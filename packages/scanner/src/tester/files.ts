/**
 * Project files (a Files list and `@filename` in steps): files the person keeps in
 * contextmachines/files/, beside contextmachines/tests, for an upload step to give a file field. A goal
 * or step names one as `@expenses.csv`; the upload action names it the same way, and a saved test replays
 * it by that name on any machine that has the folder. Only a file in that folder, by its plain name, is
 * ever given: no paths, no "..", no hidden files, no link that leads out of it, at most 10 MB. A goal
 * that names one the folder doesn't have ends BLOCKED PROJECT_FILE_MISSING before anything is opened.
 */
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The most a project file may weigh. */
export const PROJECT_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** The longest name a project file may have. */
const NAME_MAX = 100;
/** A project file's name: letters, digits, spaces, dots, dashes and underscores, starting with a letter or digit, with an ending. */
const SAFE = /^[A-Za-z0-9][A-Za-z0-9 ._-]*\.[A-Za-z0-9]{1,10}$/;
/**
 * The endings a `@name` in words is read as a file by, whether the folder has it or not (so "@john.doe"
 * is a handle, not a missing file). A name the folder has counts whatever its ending.
 */
const FILE_ENDINGS = /\.(csv|tsv|json|jsonl|ndjson|xlsx|xls|xlsm|ods|numbers|pdf|png|jpe?g|gif|webp|svg|bmp|tiff?|heic|avif|ico|txt|md|rtf|docx?|odt|pages|pptx?|odp|key|zip|gz|tar|7z|xml|html?|ya?ml|toml|ics|vcf|ofx|qfx|qif|mt940|sta|mp3|mp4|m4a|wav|ogg|mov|webm|avi|mkv|gpx|kml|kmz|geojson|epub|log|sql|eml|msg|p7s|der|ttf|otf|woff2?)$/i;
/** A file that reads as a key, whatever its name: never given. */
const PEM_KEY = /-----BEGIN [A-Z0-9 ]*(PRIVATE KEY|KEY BLOCK)-----/;

/** Where a project's files live: `files/` beside `tests/` in its contextmachines folder. */
export const projectFilesDir = (outDir: string) => join(outDir, "files");

/** Whether a name is a project file's plain name (no path, no "..", not hidden, a safe ending, short). */
export function safeFileName(name: string): boolean {
  return name.length <= NAME_MAX && SAFE.test(name) && !name.includes("..") && name.trim() === name;
}

/**
 * A file's name as it is kept: its last part only (a path's folders dropped), anything but letters,
 * digits, spaces, dots, dashes and underscores made a dash, leading dots and dashes dropped, shortened
 * with its ending kept. Undefined when nothing safe is left (or it has no ending).
 */
export function cleanFileName(raw: string): string | undefined {
  let name = String(raw).split(/[\\/]/).pop() ?? "";
  name = name.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/[^A-Za-z0-9 ._-]/g, "-").replace(/\.{2,}/g, ".").replace(/\s+/g, " ").trim().replace(/^[ .\-_]+/, "");
  if (name.length > NAME_MAX) {
    const dot = name.lastIndexOf(".");
    const ending = dot > 0 ? name.slice(dot) : "";
    name = name.slice(0, NAME_MAX - ending.length).trim() + ending;
  }
  return safeFileName(name) ? name : undefined;
}

/** The project's files, by name (only plain files with safe names, not links), with their sizes. */
export function listProjectFiles(dir: string | undefined): { name: string; bytes: number }[] {
  if (!dir) return [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  const out: { name: string; bytes: number }[] = [];
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (!safeFileName(name)) continue;
    try {
      const st = lstatSync(join(dir, name));
      if (st.isFile()) out.push({ name, bytes: st.size });
    } catch {
      /* gone meanwhile */
    }
  }
  return out;
}

/**
 * The project files a goal or its steps name as `@name.ext`. A name counts when its ending is a file's
 * (FILE_ENDINGS) or the folder has it; an email address (a word right before the @) never does.
 */
export function fileMentions(words: string, have: readonly string[] = []): string[] {
  const found = new Set<string>();
  const re = /(?<![\w@./\\-])@([A-Za-z0-9][A-Za-z0-9._-]*)/g;
  for (const m of words.matchAll(re)) {
    const name = m[1]!.replace(/[.\-_]+$/, "");
    if (!name.includes(".")) continue;
    if (have.includes(name) || (FILE_ENDINGS.test(name) && safeFileName(name))) found.add(name);
  }
  return [...found];
}

/** The `@names` the words give that the folder doesn't have. */
export function missingProjectFiles(dir: string | undefined, words: string): string[] {
  const have = listProjectFiles(dir).map((f) => f.name);
  return fileMentions(words, have).filter((n) => !have.includes(n));
}

/** Why a test naming files the folder doesn't have wasn't run, and the fix. */
export function projectFileMissingWords(names: readonly string[]): string {
  const list = names.slice(0, 5).map((n) => `@${n}`).join(", ");
  return `PROJECT_FILE_MISSING: ${list} ${names.length === 1 ? "isn't" : "aren't"} in the project's files, so this test wasn't run. Put ${names.length === 1 ? "it" : "them"} in contextmachines/files/ (or add ${names.length === 1 ? "it" : "them"} under Files in the project's Settings), then run it again.`;
}

/**
 * The path of a project file to upload, by its plain name ("expenses.csv" or "@expenses.csv"), or why not.
 * Only a plain file right in the folder (a link is followed only when it stays inside it), at most 10 MB,
 * that doesn't read as a key.
 */
export function projectFile(dir: string | undefined, value: string): { path: string; name: string } | { refused: string } {
  const name = value.trim().replace(/^@/, "");
  if (!safeFileName(name)) return { refused: `"${name.slice(0, 60)}" isn't a project file's name: give its plain name, like @expenses.csv` };
  if (!dir) return { refused: `PROJECT_FILE_MISSING: @${name} isn't in the project's files (contextmachines/files/)` };
  let real: string;
  let root: string;
  try {
    root = realpathSync(dir);
    real = realpathSync(join(dir, name));
  } catch {
    return { refused: `PROJECT_FILE_MISSING: @${name} isn't in the project's files (contextmachines/files/)` };
  }
  if (real !== join(root, name) && !real.startsWith(root + "/") && !real.startsWith(root + "\\")) return { refused: `@${name} leads outside the project's files: it is never uploaded` };
  const st = lstatSync(real);
  if (!st.isFile()) return { refused: `@${name} isn't a file` };
  if (st.size > PROJECT_FILE_MAX_BYTES) return { refused: `@${name} is over 10 MB` };
  try {
    const head = Buffer.alloc(8192);
    const fd = openSync(real, "r");
    const n = readSync(fd, head, 0, head.length, 0);
    closeSync(fd);
    if (PEM_KEY.test(head.subarray(0, n).toString("latin1"))) return { refused: `@${name} reads as a key: it is never uploaded` };
  } catch {
    return { refused: `@${name} can't be read` };
  }
  return { path: real, name };
}

/** Keeps a file in the project's files under a safe name: its kept name, or why not. Replaces one of the same name. */
export function addProjectFile(dir: string, rawName: string, data: Buffer): { name: string } | { error: string } {
  const name = cleanFileName(rawName);
  if (!name) return { error: "That file's name can't be kept: give it a name with an ending, like expenses.csv." };
  if (data.length > PROJECT_FILE_MAX_BYTES) return { error: "That file is over 10 MB." };
  if (PEM_KEY.test(data.subarray(0, 8192).toString("latin1"))) return { error: "That file reads as a key, so it isn't kept." };
  mkdirSync(dir, { recursive: true });
  const path = join(dir, name);
  try {
    if (lstatSync(path).isSymbolicLink() || !lstatSync(path).isFile()) return { error: `${name} is already there and isn't a plain file.` };
  } catch {
    /* new */
  }
  writeFileSync(path, data);
  return { name };
}

/** Deletes a project file by its plain name: whether it was there. */
export function removeProjectFile(dir: string, name: string): boolean {
  if (!safeFileName(name)) return false;
  const path = join(dir, name);
  try {
    if (!lstatSync(path).isFile()) return false;
  } catch {
    return false;
  }
  rmSync(path);
  return true;
}
