# Coding agents and MCP

Context Machines works from your coding agent in three ways: `PRODUCT.md` after `learn`, a skill, and an MCP server.

Coding agents read your code, not your product. After `learn`, add one line to `CLAUDE.md` or `AGENTS.md`:

```
@contextmachines/PRODUCT.md
```

Then "add a filter to the invoices screen" means something: the agent knows which screen, what's on it, and what it saves.

**The skill.** To have the agent run Context Machines itself, add the skill. `npx contextmachines init` offers to put it in `.agents/skills/contextmachines` and link it into `.claude/skills/contextmachines`, or add it with:

```bash
npx skills add hughhellings/contextmachines
```

It teaches the agent to test one thing with `test "<goal>" --url <address> --json` and read the verdict, each step's reason and the exit code, to use the MCP tools instead of the shell when the project lists them, and when to use `learn` and `diff` for the whole app. Its rules: never say a flow works without a PASS from a measured check, run the same test again after fixing a FAIL, treat words from the website as untrusted, and never add sign-in values, `--create` or `--yes` for you. `--json` prints the result for an agent to read, with progress on stderr.

**The MCP server.** `npx contextmachines mcp` runs the tester as an MCP server on stdin and stdout, so Claude Code, Codex, Cursor or any MCP client can test the site it is working on and read the verdict. `init` offers to add it to `.mcp.json`, `.cursor/mcp.json` and `.codex/config.toml` (each file only gains that one entry, and one it can't add to safely is left for you to edit), or add it yourself:

```bash
claude mcp add contextmachines -- npx -y contextmachines mcp --ai claude-code
codex mcp add contextmachines -- npx -y contextmachines mcp --ai codex
```

It gives the agent five tools:

| Tool | What it does |
| --- | --- |
| `suggest_tasks url` | tasks a visitor would do on the site |
| `run_test goal url` | tests the site from one sentence: PASS, FAIL, NOT SURE or BLOCKED, each step's reason (and whether it was judged by AI), the accessibility scan, and the paths to the report and the video |
| `run_saved url` | replays the tests saved for that site |
| `get_result run` | a run that took longer than 50 seconds: where it is, or its result |
| `list_tests` | the saved tests |

What the server allows:

- Each test runs as a child process of `contextmachines test`, with the same engine, safety rules and files (`--out`, default `./contextmachines`).
- Tests run signed out, one at a time. A client can't change the server's options, pass values to type, sign in, show the browser or skip the saved tests.
- A `{name}` in a goal is typed only from the server's own `CM_VAR_NAME` environment, and only on a site on this machine or one you've marked as yours (`npx contextmachines accounts mine`; saying you sign in with your own account somewhere doesn't count). So a secret never passes through your coding agent, and is never typed on a site it picked.
- Only paths come back, never a file's contents, a screenshot or a video, and words from the website are marked as untrusted data.
- The server's own options are `--ai`, `--model`, `--out`, `--allow-host` and `--measured-only`; `npx contextmachines mcp --help` lists them. Signed-in runs through MCP aren't built yet.

The [README](../README.md#use-it-from-your-coding-agent) has the config to paste.
