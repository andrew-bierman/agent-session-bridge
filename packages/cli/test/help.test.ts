import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "bun:test";

import { cliCommands, usageLines } from "../src/help.js";
import { runCli } from "../src/index.js";

const repoRoot = resolve(import.meta.dirname, "..", "..", "..");

async function runWithCorruptRegistry(
  argv: string[],
  homeDir = "/nonexistent-home",
): Promise<{ exitCode: number; lines: string[] }> {
  const lines: string[] = [];
  const exitCode = await runCli(argv, {
    homeDir,
    load: async () => {
      throw new Error("corrupt registry");
    },
    save: async () => {},
    stdout: (line) => lines.push(line),
  });
  return { exitCode, lines };
}

async function runWithEmptyRegistry(
  argv: string[],
): Promise<{ exitCode: number; lines: string[] }> {
  const lines: string[] = [];
  const exitCode = await runCli(argv, {
    load: async () => ({ version: 1, conversations: [] }),
    save: async () => {},
    stdout: (line) => lines.push(line),
  });
  return { exitCode, lines };
}

describe("CLI help", () => {
  it.each(["help", "--help", "-h"])(
    "prints usage for %s without loading the registry",
    async (flag) => {
      const { exitCode, lines } = await runWithCorruptRegistry([flag]);

      expect(exitCode).toBe(0);
      expect(lines).toEqual(usageLines());
    },
  );

  it.each(["--help", "-h"])(
    "prints usage for setup %s without running setup",
    async (flag) => {
      const homeDir = await mkdtemp(
        join(tmpdir(), "agent-session-bridge-help-"),
      );

      const { exitCode, lines } = await runWithCorruptRegistry(
        ["setup", flag],
        homeDir,
      );

      expect(exitCode).toBe(0);
      expect(lines).toEqual(usageLines());
      expect(await readdir(homeDir)).toEqual([]);
    },
  );

  it.each(["--version", "-V"])(
    "prints the root package version for %s",
    async (flag) => {
      const { version } = JSON.parse(
        await readFile(join(repoRoot, "package.json"), "utf8"),
      ) as { version: string };

      const { exitCode, lines } = await runWithCorruptRegistry([flag]);

      expect(exitCode).toBe(0);
      expect(lines).toEqual([version]);
    },
  );

  it("names an unknown command, prints usage, and fails", async () => {
    const { exitCode, lines } = await runWithEmptyRegistry(["instal"]);

    expect(exitCode).toBe(1);
    expect(lines).toEqual(["unknown command: instal", ...usageLines()]);
  });

  it("still lists conversations when no command is given", async () => {
    expect(await runWithEmptyRegistry([])).toEqual({ exitCode: 0, lines: [] });
  });

  it("lists every command that runCli dispatches", async () => {
    const source = await readFile(
      join(import.meta.dirname, "..", "src", "index.ts"),
      "utf8",
    );
    const dispatched = new Set(
      [...source.matchAll(/command === "([a-z][a-z-]*)"/g)].map(
        (match) => match[1]!,
      ),
    );

    expect(cliCommands.map(({ name }) => name).sort()).toEqual(
      [...dispatched].sort(),
    );
  });
});
