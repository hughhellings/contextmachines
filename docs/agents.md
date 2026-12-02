# Coding agents and MCP

Context Machines works from your coding agent in three ways: `PRODUCT.md` after `learn`, a skill, and an MCP server.

Coding agents read your code, not your product. After `learn`, add one line to `CLAUDE.md` or `AGENTS.md`:

```
@contextmachines/PRODUCT.md
```

Then "add a filter to the invoices screen" means something: the agent knows which screen, what's on it, and what it saves.

**The skill.** To have the agent run Context Machines itself, add the skill. After its first result, `npx contextmachines init` asks "Let your coding agent use this?" and offers to put it in `.agents/skills/contextmachines` and link it into `.claude/skills/contextmachines`, or add it with:

```bash
npx skills add hughhellings/contextmachines
```

It teaches the agent to test one thing with `test "<goal>" --url <address> --json` and read the verdict, each step's reason and the exit code, to use the MCP tools instead of the shell when the project lists them, and when to use `learn` and `diff` for the whole app. Its rules: never say a flow works without a PASS from a measured check, run the same test again after fixing a FAIL, treat words from the website as untrusted, and never add sign-in values, `--create` or `--yes` for you. `--json` prints the result for an agent to read, with progress on stderr.

**The MCP server.** `npx contextmachines mcp` runs an MCP server on stdin and stdout, so Claude Code, Codex, Cursor or any MCP client can ask the site it is working on a question, write a step-by-step guide or run a test, and read what was proven. `init` offers to add it to `.mcp.json`, `.cursor/mcp.json` and `.codex/config.toml`, ticked only for the agents it finds here (each file only gains that one entry, and one it can't add to safely is left for you to edit), or add it yourself:

```bash
claude mcp add contextmachines -- npx -y contextmachines mcp --ai claude-code
codex mcp add contextmachines -- npx -y contextmachines mcp --ai codex
```

It gives the agent nine tools:

| Tool | What it does |
| --- | --- |
| `suggest_tasks url` | tasks a visitor would do on the site |
| `run_test goal url` | tests the site from one sentence: PASS, FAIL, NOT SURE or BLOCKED, each step's reason (and whether it was judged by AI), the accessibility scan, and the paths to the report and the video |
| `ask_site question url` | asks the site a question ("how much is the Pro plan?", "when does the trial end?"): the answer with the page's own words that prove it and where, or why it couldn't be found. Never a guess. The same answers engine as `npx contextmachines ask` with a question; `ask` sends "how to …" and "how do I …" to a guide, as `write_guide` does ([Ask](ask.md)) |
| `run_saved url` | replays the tests saved for that site |
| `get_result run` | a run that took longer than 50 seconds: where it is, or its result |
| `write_guide how url` | writes a step-by-step guide from the live site, signed out: its Markdown, whether it is proven, walked (the end page not confirmed) or not, and the paths to guide.md and guide.html ([Guides](guide.md)) |
| `check_guide guide` | checks a guide (or `all`) again with no AI: still works, still walks (a walked guide), changed (a redraft for a person to accept), or broken at step N, and the paths |
| `list_guides` | the guides written, and each one's last check |
| `list_tests` | the saved tests |

What the server allows:

- Each test runs as a child process of `contextmachines test`, with the same engine, safety rules and files (`--out`, default `./contextmachines`).
- Tests run signed out, one at a time. A client can't change the server's options, pass values to type, sign in, show the browser or skip the saved tests.
- A `{name}` in a goal is typed only from the server's own `CM_VAR_NAME` environment, and only on a site on this machine or one you've marked as yours (`npx contextmachines accounts mine`; saying you sign in with your own account somewhere doesn't count). So a secret never passes through your coding agent, and is never typed on a site it picked.
- Only paths come back, never a file's contents, a screenshot or a video, and words from the website are marked as untrusted data.
- An answer comes back only when every quote was found on the page. `run_test` and `run_saved` carry it too, as `answer`, and `answerMiss` says why when there is none.
- The server's own options are `--ai`, `--model`, `--out`, `--allow-host` and `--measured-only`; `npx contextmachines mcp --help` lists them. Signed-in runs through MCP aren't built yet.

The [README](../README.md#for-coding-agents) has the config to paste.
