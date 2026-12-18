import { expect, mock, onTestFinished, test, vi } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import { createLoops, parseDuration } from "../src/loop.ts"

test("parses loop intervals", () => {
  expect(parseDuration("90s")).toBe(90_000)
  expect(parseDuration("30m")).toBe(1_800_000)
  expect(parseDuration("1h")).toBe(3_600_000)
  expect(parseDuration("1.5h")).toBe(5_400_000)
  expect(parseDuration("2d")).toBe(172_800_000)
})

test("rejects prompts that are not intervals", () => {
  expect(parseDuration("check")).toBeUndefined()
  expect(parseDuration("30")).toBeUndefined()
})

const me = { sessionID: "ses_a" }
const once = { action: "schedule", prompt: "check", after: "1s" }
const repeat = { action: "schedule", prompt: "repeat", every: "1s" }
type Saved = { id: string; nextAt: number; runs: number }

function advance(ms = 0) {
  vi.advanceTimersByTime(ms)
  return new Promise<void>((resolve) => setImmediate(resolve))
}

function fixture() {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const saved = new Map<string, Saved>()
  const gates: Partial<Record<"wait" | "prompt" | "set" | "remove", Promise<void>>> = {}
  function pause(operation: keyof typeof gates) {
    const { promise, resolve } = Promise.withResolvers<void>()
    gates[operation] = promise
    return resolve
  }
  const session = {
    get: async () => ({ location: { directory: "/a" } }),
    wait: mock(async () => gates.wait),
    prompt: mock(async () => gates.prompt),
    synthetic: mock(async () => {}),
  }
  const storage = {
    get: async (key: string) => saved.get(key),
    set: mock(async (key: string, value: Saved) => {
      await gates.set
      saved.set(key, value)
    }),
    remove: mock(async (key: string) => {
      await gates.remove
      saved.delete(key)
    }),
    async scan({ prefix, after = "" }: { prefix: string; after?: string }) {
      const [key, more] = [...saved.keys()].filter((k) => k.startsWith(prefix) && k > after).sort()
      return { entries: key ? [{ key, value: saved.get(key) }] : [], next: more ? key : undefined }
    },
  }
  const load = (directory = "/a") =>
    createLoops({ location: { directory }, session, storage: { ...storage } } as unknown as Plugin.Context)
  return { loops: load(), load, session, storage, saved, pause }
}

test("/loop stop by ID revokes only the matching wake-up waiting for idle", async () => {
  const { loops, session, saved, pause } = fixture()
  const idle = pause("wait")
  await loops.tool.execute(once, me)
  const { id } = saved.values().next().value!
  await loops.tool.execute({ ...once, prompt: "keep", after: "2s" }, me)
  await advance(1000)
  expect(session.wait).toHaveBeenCalledTimes(1)
  await loops.command(me.sessionID, `stop ${id}`)
  expect(session.synthetic).toHaveBeenCalledWith({ ...me, text: `Stopped loop ${id}.` })
  idle()
  await advance()
  expect(session.prompt).not.toHaveBeenCalled()
  await advance(1000)
  expect(session.prompt).toHaveBeenCalledWith({ ...me, text: expect.stringContaining("keep") })
  expect(saved.size).toBe(0)
  expect((await loops.tool.execute({ action: "stop", id }, me)).content).toBe("No matching loop.")
})

test("tool stop during delivery prevents a recurring wake-up from returning on restore", async () => {
  const { loops, session, saved, pause } = fixture()
  const delivered = pause("prompt")
  await loops.tool.execute(repeat, me)
  const { id } = saved.values().next().value!
  await advance(1000)
  expect(session.prompt).toHaveBeenCalledTimes(1)
  expect((await loops.tool.execute({ action: "stop", id }, me)).content).toContain(id)
  delivered()
  await advance()
  expect(vi.getTimerCount()).toBe(0)
  await loops.restore()
  await advance(1000)
  expect(saved.size).toBe(0)
  expect(session.prompt).toHaveBeenCalledTimes(1)
})

for (const initial of [true, false]) {
  test(`stop waits for the ${initial ? "initial" : "recurring"} write and deletes last`, async () => {
    const { loops, session, storage, saved, pause } = fixture()
    if (!initial) await loops.tool.execute(repeat, me)
    const written = pause("set")
    const scheduling = initial ? loops.command(me.sessionID, "1s check") : advance(1000)
    await advance()
    expect(storage.set).toHaveBeenCalledTimes(initial ? 1 : 2)
    const stop = loops.tool.execute({ action: "stop" }, me)
    const again = loops.tool.execute({ action: "stop" }, me)
    await advance()
    const pending = Bun.peek(stop) === stop && Bun.peek(again) === again
    written()
    await Promise.all([scheduling, stop, again])
    expect(storage.remove).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    await advance(1000)
    expect(saved.size).toBe(0)
    expect(pending).toBe(true)
    expect(session.prompt).toHaveBeenCalledTimes(initial ? 0 : 1)
  })
}

test("stop all revokes every restored page in this session before the first deletion finishes", async () => {
  const { loops, load, saved, session, pause } = fixture()
  await loops.tool.execute(once, me)
  await loops.tool.execute(repeat, me)
  await loops.tool.execute(once, { sessionID: "ses_b" })
  await loops.dispose()
  const next = load()
  await next.restore()
  const deleted = pause("remove")
  const stopping = next.command(me.sessionID, "stop")
  await advance(1000)
  deleted()
  await stopping
  await advance()
  expect(session.prompt).toHaveBeenCalledTimes(1)
  expect(session.prompt).toHaveBeenCalledWith({ sessionID: "ses_b", text: expect.stringContaining("check") })
  expect(saved.size).toBe(0)
})

test("a second location cannot restore a wake-up already waiting in the session's directory", async () => {
  const { loops, load, session, pause } = fixture()
  const idle = pause("wait")
  await loops.restore()
  await loops.tool.execute(once, me)
  await advance(1000)
  await load("/b").restore()
  await advance(1)
  idle()
  await advance()
  expect(session.prompt).toHaveBeenCalledTimes(1)
})

test("unload retires an idle waiter but leaves its one-shot for the next setup", async () => {
  const { loops, load, session, saved, pause } = fixture()
  const idle = pause("wait")
  await loops.tool.execute(once, me)
  await advance(1000)
  await loops.dispose()
  idle()
  await advance()
  expect(session.prompt).not.toHaveBeenCalled()
  expect(saved.size).toBe(1)
  await load().restore()
  await advance(2000)
  expect(session.prompt).toHaveBeenCalledTimes(1)
  expect(saved.size).toBe(0)
})

test("unload drains a submitted one-shot before another setup restores", async () => {
  const { loops, load, session, saved, pause } = fixture()
  const delivered = pause("prompt")
  await loops.tool.execute(once, me)
  await advance(1000)
  const disposing = loops.dispose()
  await advance()
  const pending = Bun.peek(disposing) === disposing
  delivered()
  await disposing
  expect(pending).toBe(true)
  expect(saved.size).toBe(0)
  await load().restore()
  await advance(1000)
  expect(session.prompt).toHaveBeenCalledTimes(1)
})

test("a live recurring loop schedules its next interval from delivery", async () => {
  const { loops, session, saved, pause } = fixture()
  const delivered = pause("prompt")
  await loops.tool.execute(repeat, me)
  await advance(1000)
  await advance(5000)
  expect(session.prompt).toHaveBeenCalledTimes(1)
  delivered()
  await advance()
  expect(saved.values().next().value).toMatchObject({ runs: 1, nextAt: Date.now() + 1000 })
  await advance(1000)
  expect(session.prompt).toHaveBeenCalledTimes(2)
})
