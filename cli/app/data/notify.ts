/**
 * Each project's webhook for results (Settings > Results to a channel): kept in its own owner-only file
 * (webhooks.json in the app's folder), never in projects.json, a run folder or a result. The page only
 * ever sees its host, kind and when it sends (ProjectNotify).
 */
import { join } from "node:path";
import type { ProjectNotify } from "../contracts.ts";
import { checkWebhook, hookHost, kindOfHook, NOTIFY_WHENS, type NotifyWhen } from "../../webhook.ts";
import { bad, isObj, readJson, writeJson } from "./util.ts";

export interface StoredHook {
  url: string;
  when: NotifyWhen;
}

export class NotifyStore {
  readonly file: string;
  private hooks: Record<string, StoredHook>;

  constructor(dir: string) {
    this.file = join(dir, "webhooks.json");
    const read = readJson<unknown>(this.file);
    this.hooks = {};
    if (isObj(read)) {
      for (const [id, v] of Object.entries(read)) {
        if (!isObj(v) || typeof v.url !== "string" || "error" in checkWebhook(v.url)) continue;
        this.hooks[id] = { url: v.url, when: NOTIFY_WHENS.includes(v.when as NotifyWhen) ? (v.when as NotifyWhen) : "failures" };
      }
    }
  }

  /** The address itself: for sending only, never for the page. */
  get(projectId: string): StoredHook | undefined {
    return this.hooks[projectId];
  }

  /** What the page sees: the host, the kind and when. */
  shown(projectId: string): ProjectNotify | undefined {
    const h = this.hooks[projectId];
    return h ? { host: hookHost(h.url), kind: kindOfHook(h.url), when: h.when } : undefined;
  }

  /**
   * Saves, changes or removes a project's webhook. `url`: a new address (checked), or null / "" to remove
   * it; left out, only `when` changes (there must be one already).
   */
  set(projectId: string, patch: unknown): ProjectNotify | undefined {
    if (!isObj(patch)) throw bad("Send the webhook's address.");
    const when = patch.when === undefined ? undefined : NOTIFY_WHENS.includes(patch.when as NotifyWhen) ? (patch.when as NotifyWhen) : null;
    if (when === null) throw bad('When to send is "failures" (only when a test didn\'t pass) or "every" (every run).');
    if (patch.url === null || patch.url === "") {
      delete this.hooks[projectId];
      this.save();
      return undefined;
    }
    if (patch.url === undefined) {
      const had = this.hooks[projectId];
      if (!had) throw bad("Save a webhook address first.");
      if (when) had.when = when;
      this.save();
      return this.shown(projectId);
    }
    const checked = checkWebhook(patch.url);
    if ("error" in checked) throw bad(checked.error);
    this.hooks[projectId] = { url: checked.url, when: when ?? this.hooks[projectId]?.when ?? "failures" };
    this.save();
    return this.shown(projectId);
  }

  remove(projectId: string): void {
    if (!this.hooks[projectId]) return;
    delete this.hooks[projectId];
    this.save();
  }

  private save(): void {
    writeJson(this.file, this.hooks);
  }
}
