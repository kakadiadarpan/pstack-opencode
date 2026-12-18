import { expect, test } from "bun:test"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { distDir } from "../src/assets.ts"

test("the packaged statechart launcher accepts Lean arguments under node_modules", async () => {
  const root = await mkdtemp(join(tmpdir(), "pstack-statechart-"))
  try {
    const scripts = join(root, "node_modules/pstack-opencode/dist/skills/statechart/scripts")
    await cp(join(distDir, "skills/statechart/scripts"), scripts, { recursive: true })
    const result = Bun.spawnSync(["./statechart", "missing.lean", "example"], { cwd: scripts })
    expect(result.stderr.toString()).toContain("Cannot find Lean file missing.lean")
    expect(result.exitCode).toBe(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
