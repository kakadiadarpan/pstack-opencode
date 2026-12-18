import { type Plugin, Skill } from "@opencode/plugin"
import type { CommandDefinition, CommandInvocation } from "@opencode/plugin/promise/command"
import { expect, test } from "bun:test"
import { join } from "node:path"
import { distDir, manifest } from "../src/assets.ts"
import plugin from "../src/index.ts"
import upstream from "../upstream.json"

test("the shipped manifest covers the pinned pstack skills", async () => {
  expect(manifest.upstream).toBe(upstream.sha)
  const skills = new Set(manifest.skills.map((skill) => skill.id))
  for await (const file of new Bun.Glob("*/SKILL.md").scan(join(import.meta.dir, "../vendor/pstack/skills"))) {
    const id = file.split("/")[0]!
    if (id !== "make-bot-ui") expect(skills).toContain(id)
  }
  expect(await Bun.file(join(distDir, "skills/poteto-mode/worker.md")).exists()).toBe(true)
})

function registry<T>(add: (entry: T) => void) {
  return { transform: (register: (editor: { add: typeof add }) => void) => register({ add }) }
}

test.each(["reframe", "no-prose"])("/%s attaches the bundled skill and preserves the user's input", async (name) => {
  const prompts: unknown[] = []
  const commands = new Map<string, CommandDefinition>()
  const skills = new Map<string, Skill.Info>()
  const cleanup = await plugin.setup({
    options: {},
    location: { project: { id: "test" } },
    storage: { scan: async () => ({ entries: [] }) },
    agent: { transform() {} },
    tool: { transform() {} },
    skill: registry((skill: Skill.Info) => skills.set(skill.id, skill)),
    command: registry((command: CommandDefinition) => commands.set(command.name, command)),
    session: {
      hook() {},
      async prompt(input: unknown) {
        prompts.push(input)
      },
    },
  } as unknown as Plugin.Context)
  try {
    expect(skills.get(name)?.content).toBeTruthy()
    const sessionID = "ses_test" as CommandInvocation["sessionID"]
    const prompt = { text: "check this example", skills: [{ id: Skill.ID.make("technical-writing") }] }
    await commands.get(name)!.execute({ sessionID, prompt, delivery: "queue" })
    expect(prompts).toEqual([{
      sessionID,
      text: prompt.text,
      skills: [{ id: "technical-writing" }, { id: name }],
      delivery: "queue",
    }])
  } finally {
    await cleanup?.()
  }
})
