import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "bun:test";

import { isProjectEnabled, loadBridgeConfig } from "agent-session-bridge-core";

import { runCli } from "../src/index.js";

interface HookEntry {
  matcher?: string;
  hooks?: Array<{ type?: string; command?: string; async?: boolean }>;
}

interface HooksFile {
  hooks: Record<string, HookEntry[]>;
  [key: string]: unknown;
}

interface Workspace {
  homeDir: string;
  projectDir: string;
  otherProjectDir: string;
  configPath: string;
  registryPath: string;
  runtimeRoot: string;
  claudePath: string;
  codexPath: string;
  piPath: string;
  run(...argv: string[]): Promise<{ exitCode: number; output: string }>;
}

const foreignClaudeEntry = {
  matcher: "Bash",
  hooks: [{ type: "command", command: "other-tool claude-stop" }],
};
const foreignCodexEntry = {
  matcher: "startup",
  hooks: [{ type: "command", command: "other-tool codex-start" }],
};

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function makeWorkspace(): Promise<Workspace> {
  const rootDir = await mkdtemp(
    join(tmpdir(), "agent-session-bridge-lifecycle-"),
  );
  const homeDir = join(rootDir, "home");
  const projectDir = join(rootDir, "workspace", "demo-project");
  const otherProjectDir = join(rootDir, "workspace", "other-project");
  const bridgeDir = join(homeDir, ".agent-session-bridge");
  await mkdir(homeDir, { recursive: true });
  await mkdir(projectDir, { recursive: true });
  await mkdir(otherProjectDir, { recursive: true });

  return {
    homeDir,
    projectDir,
    otherProjectDir,
    configPath: join(bridgeDir, "config.json"),
    registryPath: join(bridgeDir, "registry.json"),
    runtimeRoot: join(bridgeDir, "runtime"),
    claudePath: join(homeDir, ".claude", "settings.json"),
    codexPath: join(homeDir, ".codex", "hooks.json"),
    piPath: join(homeDir, ".pi", "agent", "settings.json"),
    async run(...argv) {
      const lines: string[] = [];
      const exitCode = await runCli(argv, {
        cwd: projectDir,
        homeDir,
        load: async () => ({ version: 1, conversations: [] }),
        save: async () => {
          throw new Error("the registry must not be written");
        },
        stdout: (line) => lines.push(line),
      });
      return { exitCode, output: lines.join("\n") };
    },
  };
}

function codexCommand(workspace: Workspace, event: string): string {
  const hookCli = join(
    workspace.runtimeRoot,
    "packages",
    "codex",
    "src",
    "hook-cli.ts",
  );
  return `bun ${hookCli} ${event}`;
}

function commandsIn(entries: HookEntry[] | undefined): string[] {
  return (entries ?? []).flatMap((entry) =>
    (entry.hooks ?? []).flatMap((hook) => (hook.command ? [hook.command] : [])),
  );
}

describe("setup keeps other tools' settings", () => {
  it("merges the Codex hooks into an existing hooks.json", async () => {
    const workspace = await makeWorkspace();
    const preToolUse = [
      { hooks: [{ type: "command", command: "other-tool pre-tool" }] },
    ];
    await writeJson(workspace.codexPath, {
      description: "my hooks",
      hooks: { SessionStart: [foreignCodexEntry], PreToolUse: preToolUse },
    });

    expect((await workspace.run("setup")).exitCode).toBe(0);

    expect(await readJson<HooksFile>(workspace.codexPath)).toEqual({
      description: "my hooks",
      hooks: {
        SessionStart: [
          foreignCodexEntry,
          {
            matcher: "startup|resume",
            hooks: [
              {
                type: "command",
                command: codexCommand(workspace, "session-start"),
                async: true,
              },
            ],
          },
        ],
        PreToolUse: preToolUse,
        Stop: [
          {
            hooks: [
              {
                type: "command",
                command: codexCommand(workspace, "stop"),
                async: true,
              },
            ],
          },
        ],
      },
    });
  });

  it("writes identical files when it runs twice", async () => {
    const workspace = await makeWorkspace();
    await writeJson(workspace.codexPath, {
      hooks: { SessionStart: [foreignCodexEntry] },
    });
    await writeJson(workspace.claudePath, {
      hooks: { Stop: [foreignClaudeEntry] },
    });
    const paths = [
      workspace.codexPath,
      workspace.claudePath,
      workspace.piPath,
      workspace.configPath,
    ];
    const readAll = () =>
      Promise.all(paths.map((path) => readFile(path, "utf8")));

    await workspace.run("setup");
    const first = await readAll();
    await workspace.run("setup");

    expect(await readAll()).toEqual(first);
  });

  it("does not reorder a Codex hook that was added after the bridge hook", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("setup");
    const installed = await readJson<HooksFile>(workspace.codexPath);
    installed.hooks.SessionStart!.push(foreignCodexEntry);
    await writeJson(workspace.codexPath, installed);

    await workspace.run("setup");

    expect(await readJson<HooksFile>(workspace.codexPath)).toEqual(installed);
  });

  it("replaces a stale Codex bridge command and keeps its neighbours", async () => {
    const workspace = await makeWorkspace();
    const stale =
      "node /old/checkout/packages/codex/dist/codex/src/hook-cli.js";
    await writeJson(workspace.codexPath, {
      hooks: {
        SessionStart: [
          {
            matcher: "startup|resume",
            hooks: [
              { type: "command", command: `${stale} session-start` },
              { type: "command", command: "other-tool codex-start" },
            ],
          },
        ],
        Stop: [{ hooks: [{ type: "command", command: `${stale} stop` }] }],
      },
    });

    await workspace.run("setup");

    const { hooks } = await readJson<HooksFile>(workspace.codexPath);
    expect(commandsIn(hooks.SessionStart)).toEqual([
      "other-tool codex-start",
      codexCommand(workspace, "session-start"),
    ]);
    expect(commandsIn(hooks.Stop)).toEqual([codexCommand(workspace, "stop")]);
  });

  it.each([
    ["malformed JSON", '{ "hooks": '],
    ["a non-object document", "[]"],
    ["a non-object hooks value", '{ "hooks": [] }'],
  ])("rejects %s in hooks.json and writes nothing", async (_label, content) => {
    const workspace = await makeWorkspace();
    await mkdir(dirname(workspace.codexPath), { recursive: true });
    await writeFile(workspace.codexPath, content, "utf8");

    await expect(workspace.run("setup")).rejects.toThrow(workspace.codexPath);

    expect(await readFile(workspace.codexPath, "utf8")).toBe(content);
    expect(await exists(workspace.claudePath)).toBe(false);
    expect(await exists(workspace.piPath)).toBe(false);
    expect(await exists(workspace.configPath)).toBe(false);
    expect(await exists(workspace.runtimeRoot)).toBe(false);
  });

  it("treats a blank hooks.json as empty", async () => {
    const workspace = await makeWorkspace();
    await mkdir(dirname(workspace.codexPath), { recursive: true });
    await writeFile(workspace.codexPath, "\n", "utf8");

    expect((await workspace.run("setup")).exitCode).toBe(0);

    const { hooks } = await readJson<HooksFile>(workspace.codexPath);
    expect(Object.keys(hooks)).toEqual(["SessionStart", "Stop"]);
  });

  it("keeps Pi packages that are written as objects", async () => {
    const workspace = await makeWorkspace();
    const filtered = { source: "npm:pi-review-loop", skills: [] };
    await writeJson(workspace.piPath, { packages: [filtered] });

    await workspace.run("setup");

    expect(await readJson<unknown>(workspace.piPath)).toEqual({
      packages: [filtered, join(workspace.runtimeRoot, "packages", "pi")],
    });
  });
});

describe("project scope", () => {
  const load = (workspace: Workspace) =>
    loadBridgeConfig(workspace.configPath, { readFile });

  it.each(["setup", "enable"])(
    "keeps a global opt-in global when %s runs in one project",
    async (command) => {
      const workspace = await makeWorkspace();
      await workspace.run("enable", "--global");

      await workspace.run(command);

      const config = await load(workspace);
      expect(config.enabledProjects).toEqual([]);
      expect(isProjectEnabled(config, workspace.projectDir)).toBe(true);
      expect(isProjectEnabled(config, workspace.otherProjectDir)).toBe(true);
    },
  );

  it("reports the scope that setup leaves in place", async () => {
    const workspace = await makeWorkspace();
    expect((await workspace.run("setup")).output).toContain(
      `Project scope: ${workspace.projectDir}`,
    );

    await workspace.run("enable", "--global");

    expect((await workspace.run("setup")).output).toContain(
      "Project scope: global",
    );
  });

  it("disables and re-enables one project under a global opt-in", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable", "--global");

    const { exitCode, output } = await workspace.run("disable");
    expect(exitCode).toBe(0);
    expect(output).toContain(
      `Bridge sync disabled for ${workspace.projectDir}.`,
    );
    const disabled = await load(workspace);
    expect(disabled.disabledProjects).toEqual([workspace.projectDir]);
    expect(isProjectEnabled(disabled, workspace.projectDir)).toBe(false);
    expect(isProjectEnabled(disabled, workspace.otherProjectDir)).toBe(true);

    await workspace.run("enable");
    const enabled = await load(workspace);
    expect(enabled.disabledProjects).toEqual([]);
    expect(enabled.enabledProjects).toEqual([]);
    expect(isProjectEnabled(enabled, workspace.projectDir)).toBe(true);
  });

  it("removes a disabled project from the allowlist", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable");
    await workspace.run("enable", "--cwd", workspace.otherProjectDir);

    await workspace.run("disable");
    await workspace.run("disable");

    const config = await load(workspace);
    expect(config.optIn).toBe(true);
    expect(config.enabledProjects).toEqual([workspace.otherProjectDir]);
    expect(config.disabledProjects).toEqual([workspace.projectDir]);
  });

  it("does not go global when the only listed project is disabled", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable");

    await workspace.run("disable");

    const disabled = await load(workspace);
    expect(isProjectEnabled(disabled, workspace.projectDir)).toBe(false);
    expect(isProjectEnabled(disabled, workspace.otherProjectDir)).toBe(false);

    await workspace.run("enable");
    const enabled = await load(workspace);
    expect(isProjectEnabled(enabled, workspace.projectDir)).toBe(true);
    expect(isProjectEnabled(enabled, workspace.otherProjectDir)).toBe(false);
  });

  it("opts out everywhere with disable --global and keeps the lists", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable");
    const before = await load(workspace);

    const { output } = await workspace.run("disable", "--global");

    expect(output).toContain("Bridge sync disabled for all projects.");
    expect(await load(workspace)).toEqual({ ...before, optIn: false });
  });

  it("restores a global opt-in with enable --global after disable --global", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable", "--global");
    const before = await readFile(workspace.configPath, "utf8");

    await workspace.run("disable", "--global");
    const disabled = await load(workspace);
    expect(isProjectEnabled(disabled, workspace.projectDir)).toBe(false);
    expect(isProjectEnabled(disabled, workspace.otherProjectDir)).toBe(false);

    await workspace.run("enable", "--global");
    expect(await readFile(workspace.configPath, "utf8")).toBe(before);
  });

  it("previews disable without writing", async () => {
    const workspace = await makeWorkspace();
    await workspace.run("enable");
    const before = await readFile(workspace.configPath, "utf8");

    const { exitCode, output } = await workspace.run("disable", "--dry-run");

    expect(exitCode).toBe(0);
    expect(output).toContain("would be disabled");
    expect(await readFile(workspace.configPath, "utf8")).toBe(before);
  });
});

describe("a config with a malformed project list", () => {
  it.each(["setup", "enable", "disable"])(
    "stops %s before it saves over the list",
    async (command) => {
      const workspace = await makeWorkspace();
      const content = '{ "optIn": true, "disabledProjects": "/private" }\n';
      await mkdir(dirname(workspace.configPath), { recursive: true });
      await writeFile(workspace.configPath, content, "utf8");

      await expect(workspace.run(command)).rejects.toThrow(
        workspace.configPath,
      );

      expect(await readFile(workspace.configPath, "utf8")).toBe(content);
    },
  );
});

describe("uninstall", () => {
  async function installBesideOtherTools(): Promise<{
    workspace: Workspace;
    claude: unknown;
    codex: unknown;
    pi: unknown;
  }> {
    const workspace = await makeWorkspace();
    const claude = { model: "opus", hooks: { Stop: [foreignClaudeEntry] } };
    const codex = {
      description: "my hooks",
      hooks: { SessionStart: [foreignCodexEntry] },
    };
    const pi = { theme: "dark", packages: ["npm:pi-review-loop"] };
    await writeJson(workspace.claudePath, claude);
    await writeJson(workspace.codexPath, codex);
    await writeJson(workspace.piPath, pi);
    await workspace.run("setup");
    return { workspace, claude, codex, pi };
  }

  it("restores the settings that other tools had before setup", async () => {
    const { workspace, claude, codex, pi } = await installBesideOtherTools();
    const config = await readFile(workspace.configPath, "utf8");
    const registry = '{"version":1,"conversations":[]}\n';
    await writeFile(workspace.registryPath, registry, "utf8");

    const { exitCode, output } = await workspace.run("uninstall");

    expect(exitCode).toBe(0);
    expect(output).toContain(
      `Claude Code: removed 2 bridge hooks from ${workspace.claudePath}`,
    );
    expect(output).toContain(
      `Codex: removed 2 bridge hooks from ${workspace.codexPath}`,
    );
    expect(output).toContain(
      `Pi: removed 1 bridge package from ${workspace.piPath}`,
    );
    expect(await readJson<unknown>(workspace.claudePath)).toEqual(claude);
    expect(await readJson<unknown>(workspace.codexPath)).toEqual(codex);
    expect(await readJson<unknown>(workspace.piPath)).toEqual(pi);
    expect(await exists(workspace.runtimeRoot)).toBe(true);
    expect(await readFile(workspace.configPath, "utf8")).toBe(config);
    expect(await readFile(workspace.registryPath, "utf8")).toBe(registry);

    const doctor = await workspace.run("doctor");
    expect(doctor.exitCode).toBe(1);
    expect(doctor.output).toContain("WARN pi: missing package registration");
    expect(doctor.output).toContain("WARN claude: missing bridge hooks");
    expect(doctor.output).toContain("WARN codex: missing bridge hooks");
  });

  it("removes a stale bridge hook that shares an entry with another tool's hook", async () => {
    const workspace = await makeWorkspace();
    const stale =
      "node /old/checkout/packages/claude-code/dist/hook-cli.js stop";
    const other = { type: "command", command: "other-tool claude-stop" };
    await writeJson(workspace.claudePath, {
      hooks: {
        Stop: [
          { matcher: "", hooks: [{ type: "command", command: stale }, other] },
        ],
      },
    });

    const { exitCode, output } = await workspace.run("uninstall");

    expect(exitCode).toBe(0);
    expect(output).toContain(
      `Claude Code: removed 1 bridge hook from ${workspace.claudePath}`,
    );
    expect(await readJson<unknown>(workspace.claudePath)).toEqual({
      hooks: { Stop: [{ matcher: "", hooks: [other] }] },
    });
  });

  it("purges only the runtime with --purge", async () => {
    const { workspace } = await installBesideOtherTools();

    const { output } = await workspace.run("uninstall", "--purge");

    expect(output).toContain(`Runtime: removed ${workspace.runtimeRoot}`);
    expect(await exists(workspace.runtimeRoot)).toBe(false);
    expect(await exists(workspace.configPath)).toBe(true);
  });

  it("previews without writing", async () => {
    const { workspace } = await installBesideOtherTools();
    const paths = [workspace.claudePath, workspace.codexPath, workspace.piPath];
    const readAll = () =>
      Promise.all(paths.map((path) => readFile(path, "utf8")));
    const before = await readAll();

    const { exitCode, output } = await workspace.run(
      "uninstall",
      "--purge",
      "--dry-run",
    );

    expect(exitCode).toBe(0);
    expect(output).toContain("Codex: would remove 2 bridge hooks");
    expect(output).toContain(`Runtime: would remove ${workspace.runtimeRoot}`);
    expect(await readAll()).toEqual(before);
    expect(await exists(workspace.runtimeRoot)).toBe(true);
  });

  it("creates no files when nothing is installed", async () => {
    const workspace = await makeWorkspace();

    const { exitCode, output } = await workspace.run("uninstall");

    expect(exitCode).toBe(0);
    expect(output).toContain(`Codex: no bridge hook in ${workspace.codexPath}`);
    expect(await exists(workspace.claudePath)).toBe(false);
    expect(await exists(workspace.codexPath)).toBe(false);
    expect(await exists(workspace.piPath)).toBe(false);
  });

  it("changes nothing when one settings file cannot be parsed", async () => {
    const { workspace } = await installBesideOtherTools();
    const claude = await readFile(workspace.claudePath, "utf8");
    await writeFile(workspace.piPath, "{ broken", "utf8");

    await expect(workspace.run("uninstall")).rejects.toThrow(workspace.piPath);

    expect(await readFile(workspace.claudePath, "utf8")).toBe(claude);
  });

  it("works when the registry cannot be loaded", async () => {
    const { workspace, codex } = await installBesideOtherTools();

    const exitCode = await runCli(["uninstall"], {
      cwd: workspace.projectDir,
      homeDir: workspace.homeDir,
      load: async () => {
        throw new Error("corrupt registry");
      },
      save: async () => {},
      stdout() {},
    });

    expect(exitCode).toBe(0);
    expect(await readJson<unknown>(workspace.codexPath)).toEqual(codex);
  });
});
