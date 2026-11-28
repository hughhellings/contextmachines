/**
 * Your own local tasks: put them in cli/bench/local/ (ignored by git). That folder's index.ts exports
 * `apps` (fixture pages, each under its own prefix) and `tasks` (bench tasks, see tasks.ts); the
 * fixture site serves the pages and the bench runs the tasks in the local set, scored on their own
 * line. The folder is looked for when the bench runs, so nothing imports it, and a checkout without
 * one works the same. A minimal index.ts:
 *
 *   export const apps = () => [];
 *   export const tasks = [{ id: "my-task", set: "real", visitor: true, url: "https://example.com/", goal: "Open the page", expect: "pass", answer: { titleMatches: /Example/ }, mode: "my own check" }];
 */
import { existsSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { BenchTask } from "./tasks.ts";

/** Pages under their own prefix on the fixture site: true when it answered the request. */
export interface FixtureApp {
  handle(req: IncomingMessage, res: ServerResponse, url: URL, note: (line: string) => void): boolean;
}

/** What an extra folder's index.ts exports. */
export interface ExtraBench {
  /** Fresh pages (each call keeps its own records), for one fixture site. */
  apps(): FixtureApp[];
  tasks: readonly BenchTask[];
}

/** The folder of your own extra tasks, beside this file. */
const EXTRA_FOLDER = "local";
const HOME = new URL(`${EXTRA_FOLDER}/index.ts`, import.meta.url);
let loaded: Promise<ExtraBench | undefined> | undefined;

/** The optional extra fixtures, when their folder is there. */
export function extraBench(): Promise<ExtraBench | undefined> {
  loaded ??= HOME.protocol === "file:" && existsSync(HOME) ? (import(HOME.href) as Promise<ExtraBench>) : Promise.resolve(undefined);
  return loaded;
}
