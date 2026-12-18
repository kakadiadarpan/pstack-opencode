# pstack for OpenCode

pstack gives OpenCode V2 a set of workflows for debugging, designing changes, and verifying the result. Give `/poteto-mode` a goal and a way to check it. The agent picks a playbook, tracks the steps, and delegates work when needed.

```text
/poteto-mode Fix the duplicate webhook delivery. Replay the same event twice and verify that only one order is created.
```

Use a specific command like `/how` when you only need one part of the workflow.

## Install and verify

```sh
opencode plugin add github:kakadiadarpan/pstack-opencode
opencode plugin list
```

Look for `pstack` and its installed Git revision. In OpenCode, run `/poteto-help` to check that the commands are available.

Run `/setup-pstack` to choose models and a reasoning budget. It writes `~/.config/opencode/pstack/models.md` and raises `experimental.subagent_depth` to 3 if needed. Without a model sheet, workers inherit your session's model.

For one task, use `/poteto-mode` or mention `@poteto-mode` in your message. For the whole session, press `Tab` to switch to the **Poteto** agent.

### Update an existing installation

```sh
opencode plugin update github:kakadiadarpan/pstack-opencode
opencode plugin list
```

The repository checks for upstream changes every 12 hours. Run the update command to get changes that have landed on `main`.

## Pick a command

| Goal | Example prompt |
| --- | --- |
| Trace existing code | `/how Where does a webhook get retried after a timeout?` |
| Find the right design terms | `/reframe I need retries to be safe even when the first request succeeded.` |
| Compare designs | `/architect Compare a unique database constraint with a separate event log.` |
| Turn agent instructions into checks | `/no-prose Audit AGENTS.md and replace enforceable rules with tests or lint checks.` |
| Visualize a specification or proof | `/statechart Draw the proof tree for Order.unique in Order.lean.` |

`/no-prose` can edit files. Name the files you want it to cover, or it starts at the repository root.

For repeated checks, try `/loop 30m Check CI and stop when all required checks pass.` Use `/loop list` to see active loops and `/loop stop <id>` to cancel one. `/loop stop` cancels all loops in the current session.

The [manifest](dist/manifest.json) lists 63 skills and 3 agents. By default, the plugin registers 40 commands: 39 skill commands plus `/loop`. The 24 `principle-*` skills load by ID and have no slash command. See the [guide](dist/docs/guide/README.md) for the full workflows.

## Configure OpenCode

To override a model for one project, add the role to `.opencode/pstack/models.md`. Other roles keep their global settings. For example, this makes bug fixes use the current session's model:

```text
bug-fix: inherit-parent
```

For a specific model, use `provider/model#variant`. The variant sets the reasoning level. Run `/setup-pstack` to see which models and variants your providers offer.

To change plugin options, replace the existing pstack entry in `~/.config/opencode/opencode.jsonc` with the object form. Keep your other plugins in the list.

```jsonc
{
  "plugins": [{ "package": "github:kakadiadarpan/pstack-opencode", "options": { "routing": true } }]
}
```

- `routing` (default `false`) tells every session to load `poteto-mode` on its own for multi-file, design, unknown-cause bug, and perf work. Upstream has no automatic routing, so it is off by default.
- `commands` (default `true`) registers the 39 skill commands. Set it to `false` to use skill mentions instead. `/loop` stays available.

## How the OpenCode port works

This plugin adapts [Lauren Tan's pstack for Cursor](https://github.com/cursor/plugins/tree/main/pstack) to OpenCode V2.

| Cursor feature | OpenCode behavior |
| --- | --- |
| `Task` and `subagent_type` | `subagent` runs asynchronously and notifies the parent when a child finishes. Use `explore` for read-only work and `general` for helpers that need MCP. |
| Custom Mode and delegates | **Poteto** is the primary agent. `poteto-agent` handles playbook tasks. `comment-sicko` reviews comments for `/no-comments`. |
| Cloud workers | `/swarm` gives workers that edit, build, or run the app separate local Git worktrees. Read-only workers share the current checkout. |
| Model rules | The plugin includes the global model sheet and project overrides in each request. |
| Task history | `todo` keeps the current list in context. `transcripts` exports sessions as JSONL in Cursor's layout. |
| Worker instructions and project state | The plugin supplies the absolute path to `worker.md` for each kickoff and a per-project store under `~/.local/share/opencode/pstack/store/`. |

The plugin also bundles `deslop`, `control-cli`, and `control-ui` from `cursor-team-kit`, plus a `create-skill` workflow for OpenCode.

### Requirements and differences

- Subagents run on your machine. An overnight run needs the machine awake.
- The GitHub PR watcher uses Bun and the GitHub CLI (`gh`).
- [`/statechart`](dist/skills/statechart/SKILL.md) draws TLA+ state graphs and Lean 4 proof trees. For a package install, use Bun 1.1.5+ or Deno 2+. Node refuses to run TypeScript under `node_modules`. The package excludes upstream's `scripts/test/` suite.
- The benny automation pack is ported, but OpenCode has no hosted automations. You host the Slack trigger that runs `opencode run`. See [`dist/automations/benny`](dist/automations/benny/README.md).
- `make-bot-ui` is dropped. It drives Cursor's Grok Bot routines, which have no OpenCode equivalent.
- Upstream's Claude Code adapter (`docs/harness/claude-code.md`) is not shipped. The plugin and `port/rules.ts` do its job for OpenCode.
- A skill you already have with the same ID (for example your own `unslop`) takes precedence over the bundled one.
- `worktree-audit.sh` still looks for Cursor transcripts when it reports the newest chat that touched a worktree, so that column stays empty.

## Maintain the port

`vendor/` holds upstream files byte for byte, pinned in `upstream.json`. `scripts/build.ts` turns them into `dist/` in three passes:

1. `port/rules.ts` rewrites Cursor vocabulary. Every rule must still match, so an upstream rewrite fails the build instead of shipping stale text.
2. `port/overrides/` replaces the few files that are Cursor-specific end to end, such as `setup-pstack`. `port/overrides.json` pins the upstream version each override was written against, so an upstream edit to a replaced file fails the build and prints the `git diff` to port.
3. `port/additions/` adds files upstream does not have, such as the Poteto agent and `create-skill`.

The build checks generated Markdown for known Cursor-only terms and broken relative links before it replaces `dist/`.

To pull a new upstream version:

```sh
bun install
bun run sync:latest   # move the pin and re-vendor
bun run dist          # fix any failing rule, override pin, or lint hit, then rebuild
bun test && bun run typecheck
```

Commit `vendor/`, `dist/`, and `upstream.json` together.

The sync runs every 12 hours at 06:00 and 18:00 UTC. It opens a PR only after the build, typecheck, and tests pass.
If the build fails, use the commands above to reproduce it and reconcile the reported rules and overrides.

## Credits

pstack is by [Lauren Tan](https://x.com/poteto), MIT licensed. `deslop`, `control-cli`, and `control-ui` come from Cursor's `cursor-team-kit`, MIT licensed. Both licenses ship in [`dist/licenses/`](dist/licenses/). The rewrite approach borrows from [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude).
