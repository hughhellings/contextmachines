/**
 * Registering the MCP server (`npx contextmachines mcp`) with a project's coding agents, for init:
 * Claude Code's .mcp.json, Cursor's .cursor/mcp.json and Codex's .codex/config.toml. Each only ever
 * gains our one entry: a file whose other entries can't be kept exactly as they are is left alone, and
 * init says to add the entry by hand.
 */
import { isDeepStrictEqual } from "node:util";

export const MCP_NAME = "contextmachines";
/** How each agent starts the server: -y, so npx never stops to ask on a pipe nobody is reading. */
export const MCP_ENTRY = { command: "npx", args: ["-y", "contextmachines", "mcp"] } as const;

export interface McpTarget {
  /** What init's question calls it. */
  agent: "Claude Code" | "Cursor" | "Codex";
  path: string;
  kind: "json" | "toml";
}
export const MCP_TARGETS: readonly McpTarget[] = [
  { agent: "Claude Code", path: ".mcp.json", kind: "json" },
  { agent: "Cursor", path: ".cursor/mcp.json", kind: "json" },
  { agent: "Codex", path: ".codex/config.toml", kind: "toml" },
];

/** What adding our entry to a file comes to: its new text, nothing (it's there), or why it's left alone. */
export type Added = { text: string } | { already: true } | { problem: string };

const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** The indent a JSON file uses, for what's added to it: two spaces when it can't be told. */
function indentOf(text: string): string {
  return /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
}

/**
 * An mcpServers JSON file with our server in it. Only our key is added: the file is rewritten whole
 * only when that leaves every other byte as it was, else the entry is set into the text where it goes,
 * and either way the result must read back as exactly what was there plus our entry.
 */
export function addJsonServer(text: string | undefined, name = MCP_NAME, entry: object = MCP_ENTRY): Added {
  if (text === undefined || !text.trim()) return { text: `${JSON.stringify({ mcpServers: { [name]: entry } }, null, 2)}\n` };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { problem: "isn't plain JSON (comments, perhaps)" };
  }
  if (!isObject(parsed)) return { problem: "isn't a JSON object" };
  const servers = parsed.mcpServers;
  if (servers !== undefined && !isObject(servers)) return { problem: "has an mcpServers that isn't an object" };
  if (servers && Object.hasOwn(servers, name)) return { already: true };
  const wanted = { ...parsed, mcpServers: { ...(servers ?? {}), [name]: entry } };
  const indent = indentOf(text);
  const ending = /\r?\n$/.exec(text)?.[0] ?? "";
  // Laid out as JSON.stringify lays it out: rewriting it changes nothing but the entry.
  if (JSON.stringify(parsed, null, indent) === text.slice(0, text.length - ending.length)) return { text: `${JSON.stringify(wanted, null, indent)}${ending}` };
  // Laid out by hand: the entry goes in after the brace that opens mcpServers (or the file).
  const inner = (depth: number) => indent.repeat(depth);
  const body = (depth: number) => JSON.stringify(entry, null, indent).replace(/\n/g, `\n${inner(depth)}`);
  let next: string | undefined;
  const opened = servers ? /"mcpServers"\s*:\s*\{/.exec(text) : /^\s*\{/.exec(text);
  if (opened) {
    const at = opened.index + opened[0].length;
    const empty = /^\s*\}/.test(text.slice(at));
    const piece = servers ? `\n${inner(2)}${JSON.stringify(name)}: ${body(2)}` : `\n${inner(1)}"mcpServers": {\n${inner(2)}${JSON.stringify(name)}: ${body(2)}\n${inner(1)}}`;
    next = `${text.slice(0, at)}${piece}${empty ? "\n" : ","}${text.slice(at)}`;
  }
  try {
    if (next !== undefined && isDeepStrictEqual(JSON.parse(next), wanted)) return { text: next };
  } catch {
    // falls through: never written
  }
  return { problem: "couldn't take the entry without being rewritten" };
}

/** Codex's config.toml with our server's table added at its end. Nothing else in it is touched. */
export function addTomlServer(text: string | undefined, name = MCP_NAME, entry: { command: string; args: readonly string[] } = MCP_ENTRY): Added {
  const lines = text ?? "";
  const ours = new RegExp(`^\\s*\\[\\s*mcp_servers\\s*\\.\\s*(?:${name}|"${name}")\\s*\\]`, "m");
  if (ours.test(lines)) return { already: true };
  // An inline mcp_servers = { … } table can't be added to from outside it.
  if (/^\s*mcp_servers\s*=/m.test(lines)) return { problem: "sets mcp_servers in one line" };
  const block = `[mcp_servers.${name}]\ncommand = ${JSON.stringify(entry.command)}\nargs = [${entry.args.map((a) => JSON.stringify(a)).join(", ")}]\n`;
  if (!lines.trim()) return { text: block };
  return { text: `${lines}${lines.endsWith("\n") ? "" : "\n"}\n${block}` };
}

/** Adding our entry to the file at `path` (its text, or undefined when there's none). */
export function addServer(target: McpTarget, text: string | undefined): Added {
  return target.kind === "json" ? addJsonServer(text) : addTomlServer(text);
}
