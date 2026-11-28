// Adding the MCP server to a coding agent's own file: only our entry, never a rewrite of theirs.
//   node --test cli/agent-setup.test.ts
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addJsonServer, addTomlServer, MCP_ENTRY } from "./agent-setup.ts";

const ours = { contextmachines: MCP_ENTRY };

describe("an mcpServers JSON file", () => {
  it("is made when there's none", () => {
    const added = addJsonServer(undefined);
    assert.ok("text" in added);
    assert.deepEqual(JSON.parse(added.text), { mcpServers: ours });
    assert.ok(added.text.endsWith("\n"));
  });
  it("keeps the person's own layout and entries: rewritten whole only when nothing else changes", () => {
    const tidy = `${JSON.stringify({ mcpServers: { a: { command: "a" } } }, null, 2)}\n`;
    const one = addJsonServer(tidy);
    assert.ok("text" in one);
    assert.deepEqual(JSON.parse(one.text), { mcpServers: { a: { command: "a" }, ...ours } });
    const hand = `{"other": 1,\n  "mcpServers": { "a": {"command": "a"} }}`;
    const two = addJsonServer(hand);
    assert.ok("text" in two);
    assert.ok(two.text.includes(`"a": {"command": "a"}`) && two.text.includes(`{"other": 1,`), two.text);
    assert.deepEqual(JSON.parse(two.text), { other: 1, mcpServers: { a: { command: "a" }, ...ours } });
    const noServers = addJsonServer(`{ "x": [1,2] }`);
    assert.ok("text" in noServers);
    assert.deepEqual(JSON.parse(noServers.text), { x: [1, 2], mcpServers: ours });
    const empty = addJsonServer(`{"mcpServers": {}}`);
    assert.ok("text" in empty);
    assert.deepEqual(JSON.parse(empty.text), { mcpServers: ours });
  });
  it("says it's there already, and refuses what it can't add to without loss (trap)", () => {
    assert.deepEqual(addJsonServer(`{"mcpServers":{"contextmachines":{"command":"mine"}}}`), { already: true });
    assert.ok("problem" in addJsonServer("{ // a comment\n}"));
    assert.ok("problem" in addJsonServer("[]"));
    assert.ok("problem" in addJsonServer(`{"mcpServers": []}`));
  });
});

describe("Codex's config.toml", () => {
  it("gains our table at its end, and nothing else changes", () => {
    const added = addTomlServer('model = "o5"');
    assert.ok("text" in added);
    assert.equal(added.text, 'model = "o5"\n\n[mcp_servers.contextmachines]\ncommand = "npx"\nargs = ["-y", "contextmachines", "mcp"]\n');
    const fresh = addTomlServer(undefined);
    assert.ok("text" in fresh);
    assert.ok(fresh.text.startsWith("[mcp_servers.contextmachines]\n"));
  });
  it("is left alone when ours is there, or mcp_servers is one inline table", () => {
    assert.deepEqual(addTomlServer('[mcp_servers.contextmachines]\ncommand = "x"\n'), { already: true });
    assert.deepEqual(addTomlServer('[mcp_servers."contextmachines"]\ncommand = "x"\n'), { already: true });
    assert.ok("problem" in addTomlServer('mcp_servers = { other = { command = "o" } }\n'));
  });
});
