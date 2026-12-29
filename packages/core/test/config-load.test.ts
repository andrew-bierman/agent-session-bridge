import { describe, expect, it } from "bun:test";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  BridgeConfigError,
  createDefaultConfig,
  deserializeBridgeConfig,
  inspectBridgeConfig,
  isProjectEnabled,
  loadBridgeConfig,
  redactSecrets,
  serializeBridgeConfig,
  shouldSyncDirection,
} from "../src/index.js";

const configPath = "/home/example/.agent-session-bridge/config.json";
const examplesDir = resolve(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "examples",
  "config",
);

function loadRaw(raw: string) {
  return loadBridgeConfig(configPath, { readFile: async () => raw });
}

function loadValue(value: unknown) {
  return loadRaw(JSON.stringify(value));
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected the promise to reject");
}

function fullConfig() {
  return serializeBridgeConfig({ ...createDefaultConfig(), optIn: true });
}

describe("loading partial configs", () => {
  it("loads a config that only sets optIn", async () => {
    const config = await loadValue({ optIn: true });

    expect(config).toEqual({ ...createDefaultConfig(), optIn: true });
    expect(isProjectEnabled(config, "/repo/demo")).toBe(true);
  });

  it("gates projects with only the documented fields", async () => {
    const config = await loadValue({
      optIn: true,
      enabledProjects: ["/repo"],
      disabledProjects: ["/repo/private"],
    });

    expect(isProjectEnabled(config, "/repo/demo")).toBe(true);
    expect(isProjectEnabled(config, "/repo/private/nested")).toBe(false);
    expect(isProjectEnabled(config, "/other")).toBe(false);
  });

  it("stays opted out when optIn is missing", async () => {
    const config = await loadValue({ enabledProjects: ["/repo/demo"] });

    expect(isProjectEnabled(config, "/repo/demo")).toBe(false);
  });

  it("falls back to the default directions", async () => {
    const config = await loadValue({ optIn: true });

    expect(shouldSyncDirection(config, "pi", "claude")).toBe(true);
    expect(shouldSyncDirection(config, "codex", "claude")).toBe(false);
  });

  it("turns on only what a partial directions map sets to true", async () => {
    const config = await loadValue({
      optIn: true,
      directions: { "codex->claude": true },
    });

    expect(shouldSyncDirection(config, "codex", "claude")).toBe(true);
    // On by default, but left out of this map.
    expect(shouldSyncDirection(config, "pi", "claude")).toBe(false);
    expect(shouldSyncDirection(config, "claude", "pi")).toBe(false);
  });

  it("returns the defaults when the file does not exist", async () => {
    const config = await loadBridgeConfig(configPath, {
      readFile: async () => {
        throw Object.assign(new Error("missing"), { code: "ENOENT" });
      },
    });

    expect(config).toEqual(createDefaultConfig());
  });

  it("rethrows other read errors unchanged", async () => {
    const denied = Object.assign(new Error("denied"), { code: "EACCES" });
    const error = await captureError(
      loadBridgeConfig(configPath, {
        readFile: async () => {
          throw denied;
        },
      }),
    );

    expect(error).toBe(denied);
  });
});

describe("loading valid configs", () => {
  for (const name of ["global.json", "project-allowlist.json"]) {
    it(`round-trips examples/config/${name} without warnings`, async () => {
      const parsed: unknown = JSON.parse(
        await readFile(join(examplesDir, name), "utf8"),
      );
      const { config, warnings } = inspectBridgeConfig(parsed);

      expect(warnings).toEqual([]);
      expect(serializeBridgeConfig(config) as unknown).toEqual(parsed);
    });
  }

  it("loads a full config exactly as the strict loader did", async () => {
    const serialized = serializeBridgeConfig({
      ...createDefaultConfig(),
      optIn: true,
      enabledProjects: ["/repo/demo"],
      disabledProjects: ["/repo/demo/private"],
      redactionPatterns: [/secret/g, /token-\d+/iu],
    });
    const config = await loadValue(serialized);

    // What the loader returned before it tolerated partial files.
    expect(config).toEqual({
      ...serialized,
      redactionPatterns: serialized.redactionPatterns.map(
        (pattern) => new RegExp(pattern.source, pattern.flags),
      ),
    });
    expect(config.redactionPatterns.map(String)).toEqual([
      "/secret/g",
      "/token-\\d+/iu",
    ]);
  });

  it("keeps an explicitly empty redaction list empty", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      redactionPatterns: [],
    });

    expect(config.redactionPatterns).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("reports unknown fields but keeps them when saving", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      note: "mine",
    });

    expect(warnings).toEqual(['"note" is not a known field; it has no effect']);
    expect(serializeBridgeConfig(config)).toMatchObject({ note: "mine" });
  });
});

describe("loading malformed fields", () => {
  it("ignores wrong-typed fields and reports each one", () => {
    const { config, warnings } = inspectBridgeConfig({
      optIn: "yes",
      enabledProjects: "/repo",
      disabledProjects: { path: "/repo" },
      directions: ["pi->claude"],
      redactionPatterns: "secret",
    });

    expect(config).toEqual(createDefaultConfig());
    expect(warnings).toHaveLength(5);
    for (const field of [
      "optIn",
      "enabledProjects",
      "disabledProjects",
      "directions",
      "redactionPatterns",
    ]) {
      expect(warnings.some((warning) => warning.startsWith(field))).toBe(true);
    }
  });

  it("reports every missing field as defaulted", () => {
    expect(inspectBridgeConfig({}).warnings).toHaveLength(5);
  });

  it("ignores wrong-typed and unknown directions", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      directions: {
        ...createDefaultConfig().directions,
        "pi->claude": "false",
        "opencode->claude": true,
      },
    });

    expect(config.directions).toEqual({
      ...createDefaultConfig().directions,
      "pi->claude": false,
    });
    expect(warnings).toEqual([
      'directions["pi->claude"] must be a boolean, got string; treated as false',
      'directions["opencode->claude"] is not a known direction; ignored',
    ]);
  });

  it("keeps the string entries of a partly malformed allowlist", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      enabledProjects: ["/repo/demo", 42],
    });

    expect(config.enabledProjects).toEqual(["/repo/demo"]);
    expect(isProjectEnabled(config, "/repo/demo")).toBe(true);
    expect(isProjectEnabled(config, "/repo/other")).toBe(false);
    expect(warnings).toEqual([
      "enabledProjects[1] must be a string, got number; ignored",
    ]);
  });

  it("does not turn an unusable allowlist into sync for all projects", () => {
    for (const enabledProjects of ["/repo/demo", [42], null]) {
      const { config, warnings } = inspectBridgeConfig({
        ...fullConfig(),
        enabledProjects,
      });

      expect(isProjectEnabled(config, "/repo/other")).toBe(false);
      expect(warnings.at(-1)).toContain("optIn is treated as false");
    }
  });

  it("does not sync when a disabled project entry is unusable", () => {
    for (const disabledProjects of ["/repo/private", ["/a", 42]]) {
      const { config, warnings } = inspectBridgeConfig({
        ...fullConfig(),
        disabledProjects,
      });

      expect(isProjectEnabled(config, "/repo/private")).toBe(false);
      expect(warnings.at(-1)).toContain("optIn is treated as false");
    }
  });

  it("falls back to the defaults for a non-object value", () => {
    for (const value of [null, undefined, [], "config"]) {
      const { config, warnings } = inspectBridgeConfig(value);

      expect(config).toEqual(createDefaultConfig());
      expect(warnings).toHaveLength(1);
      expect(deserializeBridgeConfig(value)).toEqual(createDefaultConfig());
    }
  });
});

describe("loading a config that will be saved", () => {
  const load = (value: unknown) =>
    loadBridgeConfig(
      configPath,
      { readFile: async () => JSON.stringify(value) },
      { forWrite: true },
    );

  it("refuses a project list that saving would truncate", async () => {
    for (const lists of [
      { disabledProjects: "/repo/private" },
      { enabledProjects: ["/repo", 42] },
    ]) {
      const error = await captureError(load({ ...fullConfig(), ...lists }));

      expect(error).toBeInstanceOf(BridgeConfigError);
    }
  });

  it("accepts a partial file", async () => {
    expect((await load({ optIn: true })).optIn).toBe(true);
  });
});

describe("loading redaction patterns", () => {
  it("accepts plain strings and redacts every match", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      redactionPatterns: ["secret-\\d+"],
    });

    expect(warnings).toEqual([]);
    expect(
      redactSecrets("secret-1 and SECRET-2", config.redactionPatterns),
    ).toBe("[REDACTED] and [REDACTED]");
  });

  it("defaults missing flags on pattern objects", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      redactionPatterns: [{ source: "secret" }],
    });

    expect(config.redactionPatterns).toEqual([/secret/gi]);
    expect(warnings).toHaveLength(1);
  });

  it("skips invalid patterns without echoing them", () => {
    const { config, warnings } = inspectBridgeConfig({
      ...fullConfig(),
      redactionPatterns: [
        { source: "hunter2(", flags: "g" },
        { source: "ok", flags: "nope" },
        7,
        { source: "secret", flags: "g" },
      ],
    });

    expect(config.redactionPatterns).toEqual([/secret/g]);
    expect(warnings).toHaveLength(3);
    expect(warnings.join("\n")).not.toContain("hunter2");
  });

  it("uses the defaults when no listed pattern is usable", () => {
    const { config } = inspectBridgeConfig({
      ...fullConfig(),
      redactionPatterns: ["("],
    });

    expect(config.redactionPatterns).toEqual(
      createDefaultConfig().redactionPatterns,
    );
  });
});

describe("loading files that are not a config", () => {
  for (const [label, raw] of [
    ["malformed JSON", '{ "optIn": true, }'],
    ["an empty file", ""],
    ["an array root", "[]"],
    ["a null root", "null"],
  ] as const) {
    it(`throws BridgeConfigError naming the file for ${label}`, async () => {
      const error = await captureError(loadRaw(raw));

      expect(error).toBeInstanceOf(BridgeConfigError);
      const configError = error as BridgeConfigError;
      expect(configError.configPath).toBe(configPath);
      expect(configError.message).toContain(configPath);
      expect(configError.message).toContain("delete it");
    });
  }

  it("keeps the JSON parse error as the cause", async () => {
    const error = await captureError(loadRaw("{"));

    expect((error as BridgeConfigError).cause).toBeInstanceOf(SyntaxError);
  });
});
