import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "bun:test";

import {
  listSessionCandidatesForProject,
  syncOpenCodeSession,
} from "../src/index.js";

async function lockedWorkspace(ownerPid?: number) {
  const root = await mkdtemp(join(tmpdir(), "agent-session-bridge-lock-"));
  const registryPath = join(root, "registry.json");
  const lock = `${registryPath}.write-lock`;
  await mkdir(lock);
  if (ownerPid !== undefined)
    await writeFile(join(lock, "owner"), String(ownerPid));
  return { root, registryPath, lock };
}

const sync = (root: string, registryPath: string) =>
  syncOpenCodeSession({
    registryPath,
    homeDir: root,
    databasePath: join(root, "missing.db"),
    version: "0.0.0",
    sessionId: "ses_missing",
  });

describe("registry write lock", () => {
  it("reclaims a lock left behind by a dead process", async () => {
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    const { root, registryPath, lock } = await lockedWorkspace(dead);
    // Gets past the lock and fails on the unsupported version instead.
    await expect(sync(root, registryPath)).rejects.toThrow(
      "Unsupported OpenCode version",
    );
    expect(await readdir(root)).not.toContain(lock.split("/").pop()!);
  });

  it("keeps honoring a lock held by a live process", async () => {
    const { root, registryPath } = await lockedWorkspace(process.pid);
    await expect(sync(root, registryPath)).rejects.toThrow("write is locked");
  });

  it("releases the lock after a failed operation", async () => {
    const root = await mkdtemp(join(tmpdir(), "agent-session-bridge-lock-"));
    const registryPath = join(root, "registry.json");
    await expect(sync(root, registryPath)).rejects.toThrow(
      "Unsupported OpenCode version",
    );
    expect(await readdir(root)).toEqual([]);
  });
});

describe("session candidate discovery", () => {
  it("lists every candidate when there are many session files", async () => {
    const home = await mkdtemp(join(tmpdir(), "agent-session-bridge-many-"));
    const project = join(home, "project");
    await mkdir(project, { recursive: true });
    const dir = join(home, ".pi", "agent", "sessions");
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < 40; i += 1) {
      const timestamp = new Date(1_700_000_000_000 + i * 1000).toISOString();
      await writeFile(
        join(dir, `s${i}.jsonl`),
        JSON.stringify({
          type: "session",
          id: `pi-${i}`,
          timestamp,
          cwd: project,
        }) + "\n",
      );
    }
    const candidates = await listSessionCandidatesForProject(
      "pi",
      project,
      home,
    );
    expect(candidates).toHaveLength(40);
    expect(candidates[0]!.id).toBe("pi-39");
  });
});
