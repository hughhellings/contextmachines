/**
 * Test fixtures for the data layer: temp folders and run folders shaped as the CLI writes them
 * (contextmachines/runs/<slug>/<stamp>/result.json). No browser, no AI.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { StepResult, TestResult } from "../contracts.ts";
import { writeRunMeta, type RunMeta } from "./history.ts";

const made: string[] = [];
export function tmp(prefix = "cm-app-data-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  made.push(d);
  return d;
}
export function cleanup(): void {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true });
}

export function step(n: number, over: Partial<StepResult> = {}): StepResult {
  return { n, title: `Step ${n}`, intent: `Do step ${n}`, check: { kind: "text_visible", text: `Done ${n}` }, verdict: "passed", actions: [], ms: 1000, at: (n - 1) * 3, ...over };
}

export function result(over: Partial<TestResult> & Record<string, unknown> = {}): TestResult & Record<string, unknown> {
  const steps = (over.steps as StepResult[] | undefined) ?? [step(1), step(2)];
  return { goal: "Log in and see the dashboard", url: "http://127.0.0.1:4000/", verdict: "pass", steps, passed: steps.filter((s) => s.verdict === "passed").length, ms: 6000, startedAt: "2026-11-17T10:00:00.000Z", actions: 2, friction: [], ...over };
}

/** Writes a run folder; returns its path. */
export function writeRunDir(projectDir: string, slug: string, stamp: string, r: unknown, o: { meta?: RunMeta; files?: Record<string, string | Buffer> } = {}): string {
  const dir = join(projectDir, "contextmachines", "runs", slug, stamp);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "result.json"), typeof r === "string" ? r : `${JSON.stringify(r, null, 2)}\n`);
  if (o.meta) writeRunMeta(dir, o.meta);
  for (const [name, data] of Object.entries(o.files ?? {})) writeFileSync(join(dir, name), data);
  return dir;
}

/** Reads a zip written by export.ts (and any plain zip of deflate/stored entries): name → bytes. */
export function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0; i < count; i++) {
    const method = buf.readUInt16LE(at + 10);
    const csize = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    const lName = buf.readUInt16LE(local + 26);
    const lExtra = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + csize);
    out.set(name, method === 8 ? inflateRawSync(data) : Buffer.from(data));
    at += 46 + nameLen + extra + comment;
  }
  return out;
}
