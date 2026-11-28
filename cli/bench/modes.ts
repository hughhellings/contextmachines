/**
 * Owner-only file modes, checked where they exist. POSIX keeps a file's mode (0o600, 0o700); Windows has
 * none (statSync reads 0o666 or 0o444 whatever chmod was asked, and NTFS ACLs decide who reads a file),
 * so there only that the file or folder was written is checked, and every other check runs as everywhere.
 */
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";

export const POSIX_MODES = process.platform !== "win32";
export const NO_POSIX_MODES = "POSIX file modes don't exist on Windows: NTFS ACLs decide who can read a file";

/** Whether `path` has exactly the mode `want` (0o600 for a file, 0o700 for a folder); on Windows, that it exists. */
export function modeOk(path: string, want: number): boolean {
  if (!POSIX_MODES) return existsSync(path);
  return (statSync(path).mode & 0o777) === want;
}

/** Asserts `path` has exactly the mode `want`; on Windows, that it exists (see NO_POSIX_MODES). */
export function assertMode(path: string, want: number, message?: string): void {
  if (!POSIX_MODES) return assert.ok(existsSync(path), `${message ?? path} exists (${NO_POSIX_MODES})`);
  if (message === undefined) assert.equal(statSync(path).mode & 0o777, want);
  else assert.equal(statSync(path).mode & 0o777, want, message);
}
