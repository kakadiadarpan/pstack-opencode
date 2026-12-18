# OpenCode port and wake-ups

- Version: 1.2
- Status: Stable
- Owner: pstack-opencode
- Last updated: 2026-12-18

## Build and sync

GitHub Actions MUST schedule upstream sync every 12 hours at 06:00 and
18:00 UTC daily. Maintainers MUST also be able to trigger a sync manually.

`bun run dist` MUST derive the package from the sources in `upstream.json`,
the ordered port rules, pinned replacements and local additions. The manifest
MUST identify the source revision and expose every shipped top-level skill.

```ts
type Manifest = {
  upstream: string
  skills: { id: string; name: string; description?: string; autoinvoke?: boolean; file: string }[]
  agents: { id: string; name?: string; description?: string; mode?: "primary" | "subagent" | "all"; color?: string; file: string }[]
}
```

Sync MUST include the guide images from the pinned revision. The build MUST
copy them unchanged to `dist/docs/guide/images/`. It MUST reject stale rules,
unreviewed overrides, unsupported host instructions and broken local Markdown
links, including inline image links, before replacing `dist/`. Sync MUST
propagate build failure and MUST NOT publish a partial update. CI MUST detect
missing, modified and newly generated files.

## Plugin

OpenCode V2 MUST load the packaged skills, agents and commands. A skill
command MUST attach the matching skill to the original prompt. Principles
remain available by ID only. The plugin MUST preserve local skill precedence,
per-role model selection, project overrides and the `commands` and `routing`
options. Setup MUST offer only roles the shipped workflows use. Existing
model sheets MUST continue to resolve explicit overrides without a rewrite.
`renderSheet(projectDir: string | undefined): string` MUST resolve the global
sheet under the current `XDG_CONFIG_HOME` or `~/.config` at request time.
Project entries take precedence over global entries for the same role.
Delegation MUST use OpenCode's asynchronous `subagent` tool without
a background flag. The coordinator MUST supply the absolute path to the
bundled `poteto-mode/worker.md` in worker kickoffs.

When the plugin runs under `node_modules`, the statechart launcher MUST
avoid Node's unsupported TypeScript stripping. It MUST select a supported
Bun or Deno runtime, or explain which runtime to install. Outside
`node_modules`, it SHOULD retain upstream's Node preference.

## Loop cancellation

```ts
type Loop = { id: string; sessionID: string; prompt: string; every?: number; nextAt: number; runs: number }
type Stop = { action: "stop"; id?: string }
```

`/loop stop [id]` and the tool's `Stop` request MUST cancel matching wake-ups
in the caller's session only. Omitting the ID MUST stop all its wake-ups.
Repeating a stop MUST be safe. Once stopped, a wake-up waiting for idle MUST
NOT submit a prompt. An already submitted prompt May finish, but it MUST NOT
recreate the stored loop or schedule another timer. A subsequent restore MUST
skip stopped loops. Unloading the plugin MUST retire its timers without
deleting active schedules. A live one-shot MUST prompt once. A live recurring
loop MUST schedule its next wake-up after delivery.
