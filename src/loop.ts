import type { Plugin } from "@opencode/plugin"

type Context = Plugin.Context
type Loop = { id: string; sessionID: string; prompt: string; every?: number; nextAt: number; runs: number }
type Live = { loop: Loop; timer: ReturnType<typeof setTimeout>; delivery?: Promise<void> }
type Pending = { loop: Loop; action: "save" | "remove"; done: Promise<void> }

const prefix = "loop/"

export function parseDuration(text: string): number | undefined {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr|d)$/i)
  if (!match) return undefined
  const unit = match[2]!.toLowerCase()[0] as "s" | "m" | "h" | "d"
  return Number(match[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[unit]
}

const describe = (ms: number) =>
  ms % 3_600_000 === 0 ? `${ms / 3_600_000}h` : ms % 60_000 === 0 ? `${ms / 60_000}m` : `${Math.round(ms / 1000)}s`

const dynamicNote =
  "This is a dynamic /loop. When this turn ends without meeting the finish condition, call the `loop` tool with `after` set to when the result is next worth checking, and the same prompt. When the condition passes, do not re-arm it."

export function createLoops(ctx: Context) {
  const live = new Map<string, Live>()
  const pending = new Map<string, Pending>()
  let disposed = false

  async function persist(loop: Loop, action: Pending["action"], owner?: Live) {
    const { id } = loop
    const previous = pending.get(id)
    if (action === "remove") {
      clearTimeout(live.get(id)?.timer)
      live.delete(id)
      if (previous?.action === "remove") return previous.done
    }
    const done = Promise.resolve(previous?.done)
      .catch(() => undefined)
      .then(() => (action === "remove" ? ctx.storage.remove(prefix + id) : ctx.storage.set(prefix + id, loop)))
    const write = { loop, action, done }
    pending.set(id, write)
    try {
      await done
      if (action === "save" && pending.get(id) === write && live.get(id) === owner) arm(loop)
    } finally {
      if (pending.get(id) === write) pending.delete(id)
    }
  }

  async function fire(entry: Live) {
    const { id, sessionID, prompt, every, runs } = entry.loop
    if (disposed || live.get(id) !== entry) return
    await ctx.session.wait({ sessionID }).catch(() => undefined)
    if (disposed || live.get(id) !== entry) return
    const label = every ? `[loop ${id}, every ${describe(every)}]` : `[loop ${id}]`
    entry.delivery = ctx.session.prompt({ sessionID, text: `${label} ${prompt}` }).then(() => {
      if (live.get(id) !== entry) return
      if (!every) return persist(entry.loop, "remove")
      return persist({ ...entry.loop, runs: runs + 1, nextAt: Date.now() + every }, "save", entry)
    })
    return entry.delivery
  }

  function arm(loop: Loop) {
    if (disposed) return
    clearTimeout(live.get(loop.id)?.timer)
    const entry: Live = {
      loop,
      timer: setTimeout(() => void fire(entry).catch(console.error), Math.max(0, loop.nextAt - Date.now())),
    }
    live.set(loop.id, entry)
  }

  async function list(sessionID?: string) {
    const loops: Loop[] = []
    let after: string | undefined
    do {
      const page = await ctx.storage.scan({ prefix, limit: 500, after })
      loops.push(...page.entries.map((e) => e.value as Loop))
      after = page.next
    } while (after)
    return sessionID ? loops.filter((l) => l.sessionID === sessionID) : loops
  }

  async function schedule(sessionID: string, prompt: string, delay: number, every?: number) {
    const loop: Loop = { id: crypto.randomUUID().slice(0, 8), sessionID, prompt, every, nextAt: Date.now() + delay, runs: 0 }
    await persist(loop, "save")
    return loop
  }

  async function stop(sessionID: string, id?: string) {
    const active = new Map<string, Live | Pending>([...live, ...pending])
    const stopped = Array.from(active.values(), (entry) => entry.loop).filter(
      (loop) => loop.sessionID === sessionID && (id === undefined || loop.id === id),
    )
    await Promise.all(stopped.map((loop) => persist(loop, "remove")))
    return stopped
  }

  const render = (loops: Loop[]) =>
    loops.length === 0
      ? "No loops armed in this session."
      : loops
          .map((l) => `${l.id}: ${l.every ? `every ${describe(l.every)}` : "once"}, next ${new Date(l.nextAt).toISOString()}, ${l.runs} runs: ${l.prompt}`)
          .join("\n")

  async function restore() {
    for (const [sessionID, loops] of Map.groupBy(await list(), (loop) => loop.sessionID)) {
      const session = await ctx.session.get({ sessionID }).catch(() => undefined)
      if (session?.location.directory !== ctx.location.directory) continue
      for (const loop of loops) if (!live.has(loop.id) && !pending.has(loop.id)) arm(loop)
    }
  }

  async function dispose() {
    disposed = true
    for (const entry of live.values()) clearTimeout(entry.timer)
    await Promise.allSettled([
      ...Array.from(live.values(), (entry) => entry.delivery),
      ...Array.from(pending.values(), (write) => write.done),
    ])
    live.clear()
  }

  const tool = {
    name: "loop",
    description: [
      "Arm, list, or stop wake-ups that re-prompt this session. This is what `/loop` does.",
      "`action: \"schedule\"` with `every` (for example \"30m\", \"1h\") re-sends `prompt` on that interval until stopped. With `after` instead, it fires once, which is how a dynamic loop re-arms itself.",
      "Each wake-up waits for the session to go idle, then arrives as a user message starting with `[loop <id>]`.",
      "Give the prompt a finish condition that can pass or fail, not a duration. Stop the loop once it passes.",
    ].join("\n"),
    input: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["schedule", "list", "stop"] },
        prompt: { type: "string", description: "What to re-check or do on each wake-up, with its finish condition" },
        every: { type: "string", description: "Repeat interval such as 90s, 30m, 1h" },
        after: { type: "string", description: "One-shot delay such as 10m" },
        id: { type: "string", description: "Loop to stop. Omit to stop every loop in this session" },
      },
      required: ["action"],
      additionalProperties: false,
    },
    options: { codemode: false },
    execute: async (input: unknown, context: { sessionID: string }) => {
      const args = input as { action: string; prompt?: string; every?: string; after?: string; id?: string }
      if (args.action === "list") return { content: render(await list(context.sessionID)) }
      if (args.action === "stop") {
        const stopped = await stop(context.sessionID, args.id)
        return { content: stopped.length ? `Stopped ${stopped.map((l) => l.id).join(", ")}.` : "No matching loop." }
      }
      if (!args.prompt) throw new Error("schedule needs a prompt")
      const every = args.every ? parseDuration(args.every) : undefined
      const after = args.after ? parseDuration(args.after) : undefined
      if (!every && !after) throw new Error("schedule needs `every` or `after` as a duration such as 30m")
      const loop = await schedule(context.sessionID, args.prompt, after ?? every!, every)
      return { content: `Armed loop ${loop.id}: ${every ? `every ${describe(every)}` : "once"}, first at ${new Date(loop.nextAt).toISOString()}.` }
    },
  }

  // `/loop [interval] <prompt>`, `/loop list`, `/loop stop [id]`.
  async function command(sessionID: string, text: string) {
    if (disposed) return
    const [first = "", ...rest] = text.trim().split(/\s+/)
    if (first === "list") return ctx.session.synthetic({ sessionID, text: render(await list(sessionID)) })
    if (first === "stop") {
      const stopped = await stop(sessionID, rest[0])
      return ctx.session.synthetic({ sessionID, text: stopped.length ? `Stopped loop ${stopped.map((l) => l.id).join(", ")}.` : "No matching loop." })
    }
    const every = parseDuration(first)
    const prompt = (every ? rest.join(" ") : text).trim()
    if (!prompt) return ctx.session.synthetic({ sessionID, text: "Usage: /loop [interval] <prompt with a finish condition> | /loop list | /loop stop [id]" })
    if (every) {
      const loop = await schedule(sessionID, prompt, every, every)
      if (disposed || live.get(loop.id)?.loop !== loop) return
      await ctx.session.prompt({ sessionID, text: `[loop ${loop.id}, every ${describe(every)}] ${prompt}` })
      return
    }
    await ctx.session.prompt({ sessionID, text: `${prompt}\n\n${dynamicNote}` })
  }

  return { tool, command, restore, dispose }
}
