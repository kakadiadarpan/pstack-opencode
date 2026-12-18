import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { renderSheet } from "../src/sheet.ts"

let home: string
let project: string
const configHome = process.env.XDG_CONFIG_HOME

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "pstack-sheet-"))
  project = join(home, "project")
  process.env.XDG_CONFIG_HOME = join(home, "config")
})

afterEach(async () => {
  if (configHome === undefined) delete process.env.XDG_CONFIG_HOME
  else process.env.XDG_CONFIG_HOME = configHome
  await rm(home, { recursive: true, force: true })
})

test("without a sheet every role inherits the parent model", () => {
  expect(renderSheet(project)).toContain("No pstack model sheet")
})

test("roles resolve through the aliases and project lines win", async () => {
  await mkdir(join(home, "config/opencode/pstack"), { recursive: true })
  await writeFile(
    join(home, "config/opencode/pstack/models.md"),
    "# budget: large (xhigh)\ncode-default: p/code#xhigh\njudgment-default: p/judge#xhigh\nswarm workers: inherit-parent\n",
  )
  await mkdir(join(project, ".opencode/pstack"), { recursive: true })
  await writeFile(join(project, ".opencode/pstack/models.md"), "bug-fix: p/other#high\n")

  const sheet = renderSheet(project)
  expect(sheet).toContain("# budget: large (xhigh)")
  expect(sheet).toContain("feature, refactoring: code-default (= p/code#xhigh)")
  expect(sheet).toContain("how explainer: judgment-default (= p/judge#xhigh)")
  expect(sheet).toContain("arena runners: judgment-default, code-default (= p/judge#xhigh, p/code#xhigh)")
  expect(sheet).toContain("swarm workers: inherit-parent")
  expect(sheet).toContain("bug-fix: p/other#high")
})
