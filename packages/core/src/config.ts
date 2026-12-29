import { normalizePath } from "./path-utils.js";
import type { ToolName } from "./types.js";

type HookTool = Exclude<ToolName, "opencode">;
type HookDirection = `${HookTool}->${HookTool}`;

/** Flags for hand-written patterns that do not specify their own. */
const DEFAULT_REDACTION_FLAGS = "gi";

export interface BridgeConfig {
  optIn: boolean;
  enabledProjects: string[];
  disabledProjects: string[];
  directions: Record<`${HookTool}->${HookTool}`, boolean>;
  redactionPatterns: RegExp[];
}

export interface SerializedBridgeConfig {
  optIn: boolean;
  enabledProjects: string[];
  disabledProjects: string[];
  directions: Record<`${HookTool}->${HookTool}`, boolean>;
  redactionPatterns: Array<{
    source: string;
    flags: string;
  }>;
}

export interface BridgeConfigInspection {
  config: BridgeConfig;
  /** One message per field or entry that was ignored or defaulted. */
  warnings: string[];
  /** A project list could not be fully read, so saving `config` would lose it. */
  malformedProjectLists: boolean;
}

/** The config file exists but cannot be interpreted as a config at all. */
export class BridgeConfigError extends Error {
  readonly configPath: string;

  constructor(configPath: string, reason: string, options?: ErrorOptions) {
    super(
      `Invalid bridge config at ${configPath}: ${reason}. Fix the file, or delete it to use the default config.`,
      options,
    );
    this.name = "BridgeConfigError";
    this.configPath = configPath;
  }
}

export function createDefaultConfig(): BridgeConfig {
  return {
    optIn: false,
    enabledProjects: [],
    disabledProjects: [],
    directions: {
      "pi->pi": false,
      "pi->claude": true,
      "pi->codex": false,
      "claude->pi": true,
      "claude->claude": false,
      "claude->codex": false,
      "codex->pi": false,
      "codex->claude": false,
      "codex->codex": false,
    },
    redactionPatterns: [/sk-[a-z0-9]+/giu, /api[_-]?key\s*[:=]\s*\S+/giu],
  };
}

export function isProjectEnabled(
  config: BridgeConfig,
  projectKey: string,
): boolean {
  const normalizedProject = normalizePath(projectKey);
  const matchesScope = (candidate: string): boolean => {
    const normalizedCandidate = normalizePath(candidate);
    return (
      normalizedProject === normalizedCandidate ||
      normalizedProject.startsWith(`${normalizedCandidate}/`)
    );
  };

  if (!config.optIn) {
    return false;
  }
  if (config.disabledProjects.some(matchesScope)) {
    return false;
  }
  if (config.enabledProjects.length === 0) {
    return true;
  }
  return config.enabledProjects.some(matchesScope);
}

export function shouldSyncDirection(
  config: BridgeConfig,
  sourceTool: ToolName,
  targetTool: ToolName,
): boolean {
  if (sourceTool === "opencode" || targetTool === "opencode") return false;
  return Boolean(config.directions[`${sourceTool}->${targetTool}`]);
}

export function redactSecrets(content: string, patterns: RegExp[]): string {
  return patterns.reduce(
    (value, pattern) => value.replace(pattern, "[REDACTED]"),
    content,
  );
}

export function serializeBridgeConfig(
  config: BridgeConfig,
): SerializedBridgeConfig {
  return {
    ...config,
    redactionPatterns: config.redactionPatterns.map((pattern) => ({
      source: pattern.source,
      flags: pattern.flags,
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

function readProjectList(
  field: "enabledProjects" | "disabledProjects",
  value: unknown,
  warnings: string[],
): { projects: string[]; malformed: boolean } {
  if (value === undefined) {
    warnings.push(`${field} is missing; using an empty list`);
    return { projects: [], malformed: false };
  }
  if (!Array.isArray(value)) {
    warnings.push(
      `${field} must be an array of paths, got ${describeType(value)}; ignored`,
    );
    return { projects: [], malformed: true };
  }

  const projects: string[] = [];
  value.forEach((entry: unknown, index) => {
    if (typeof entry === "string") {
      projects.push(entry);
    } else {
      warnings.push(
        `${field}[${index}] must be a string, got ${describeType(entry)}; ignored`,
      );
    }
  });
  return { projects, malformed: projects.length !== value.length };
}

function readDirections(
  value: unknown,
  defaults: BridgeConfig["directions"],
  warnings: string[],
): BridgeConfig["directions"] {
  if (value === undefined) {
    warnings.push("directions is missing; using the defaults");
    return defaults;
  }
  if (!isRecord(value)) {
    warnings.push(
      `directions must be an object, got ${describeType(value)}; using the defaults`,
    );
    return defaults;
  }

  // A map that is present is the whole choice: a direction it does not turn on
  // stays off, as it did before this file was read leniently.
  const directions = { ...defaults };
  for (const key of Object.keys(defaults) as HookDirection[]) {
    const enabled = Object.hasOwn(value, key) ? value[key] : undefined;
    directions[key] = enabled === true;
    if (typeof enabled !== "boolean") {
      const problem =
        enabled === undefined
          ? "is missing"
          : `must be a boolean, got ${describeType(enabled)}`;
      warnings.push(`directions["${key}"] ${problem}; treated as false`);
    }
  }
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(defaults, key)) {
      warnings.push(
        `directions[${JSON.stringify(key)}] is not a known direction; ignored`,
      );
    }
  }
  return directions;
}

// Warnings name patterns by index only: a pattern can itself be a secret.
function readRedactionPatterns(
  value: unknown,
  defaults: RegExp[],
  warnings: string[],
): RegExp[] {
  if (value === undefined) {
    warnings.push("redactionPatterns is missing; using the defaults");
    return defaults;
  }
  if (!Array.isArray(value)) {
    warnings.push(
      `redactionPatterns must be an array, got ${describeType(value)}; using the defaults`,
    );
    return defaults;
  }

  const patterns: RegExp[] = [];
  value.forEach((entry: unknown, index) => {
    const label = `redactionPatterns[${index}]`;
    let source: string;
    let flags = DEFAULT_REDACTION_FLAGS;
    if (typeof entry === "string") {
      source = entry;
    } else if (isRecord(entry) && typeof entry.source === "string") {
      source = entry.source;
      if (typeof entry.flags === "string") {
        flags = entry.flags;
      } else {
        warnings.push(
          `${label}.flags is missing or not a string; using "${DEFAULT_REDACTION_FLAGS}"`,
        );
      }
    } else {
      warnings.push(
        `${label} must be a string or a { source, flags } object; ignored`,
      );
      return;
    }

    try {
      patterns.push(new RegExp(source, flags));
    } catch {
      warnings.push(`${label} is not a valid regular expression; ignored`);
    }
  });

  if (value.length > 0 && patterns.length === 0) {
    warnings.push("redactionPatterns has no usable entry; using the defaults");
    return defaults;
  }
  return patterns;
}

/**
 * Reads a parsed config leniently: usable fields are kept, everything else
 * falls back to the defaults and is reported in `warnings`.
 *
 * Project lists are the exception to plain defaulting. An empty
 * `enabledProjects` means "every project" and a lost `disabledProjects` entry
 * unblocks a project, so when a malformed list would widen what syncs, the
 * returned config has `optIn: false` instead.
 *
 * A config with no `directions` map takes the default directions. In a map that
 * is present, only the directions set to `true` are on.
 */
export function inspectBridgeConfig(value: unknown): BridgeConfigInspection {
  const defaults = createDefaultConfig();
  if (!isRecord(value)) {
    return {
      config: defaults,
      warnings: [
        `config must be an object, got ${describeType(value)}; using the defaults`,
      ],
      malformedProjectLists: false,
    };
  }

  const warnings: string[] = [];
  let optIn = defaults.optIn;
  if (typeof value.optIn === "boolean") {
    optIn = value.optIn;
  } else {
    const problem =
      value.optIn === undefined
        ? "is missing"
        : `must be a boolean, got ${describeType(value.optIn)}`;
    warnings.push(`optIn ${problem}; using the default (${defaults.optIn})`);
  }

  const enabled = readProjectList(
    "enabledProjects",
    value.enabledProjects,
    warnings,
  );
  const disabled = readProjectList(
    "disabledProjects",
    value.disabledProjects,
    warnings,
  );
  const wouldWidenScope =
    disabled.malformed || (enabled.malformed && enabled.projects.length === 0);
  if (optIn && wouldWidenScope) {
    optIn = false;
    warnings.push(
      "optIn is treated as false because ignoring the malformed project list would sync projects it was meant to exclude",
    );
  }

  const directions = readDirections(
    value.directions,
    defaults.directions,
    warnings,
  );
  const redactionPatterns = readRedactionPatterns(
    value.redactionPatterns,
    defaults.redactionPatterns,
    warnings,
  );

  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(defaults, key)) {
      warnings.push(
        `${JSON.stringify(key)} is not a known field; it has no effect`,
      );
    }
  }

  return {
    config: {
      // Unknown fields are carried along so a CLI load and save keeps them.
      ...value,
      optIn,
      enabledProjects: enabled.projects,
      disabledProjects: disabled.projects,
      directions,
      redactionPatterns,
    },
    warnings,
    malformedProjectLists: enabled.malformed || disabled.malformed,
  };
}

export function deserializeBridgeConfig(value: unknown): BridgeConfig {
  return inspectBridgeConfig(value).config;
}

export async function loadBridgeConfig(
  configPath: string,
  fs: { readFile(path: string, encoding: BufferEncoding): Promise<string> },
  /** Set by callers that save the result: saving must not drop projects. */
  { forWrite = false }: { forWrite?: boolean } = {},
): Promise<BridgeConfig> {
  let raw: string;
  try {
    raw = await fs.readFile(configPath, "utf8");
  } catch (error) {
    const nodeError = error as NodeJS.ErrnoException;
    if (nodeError.code === "ENOENT") {
      return createDefaultConfig();
    }
    throw error;
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    throw new BridgeConfigError(configPath, "it is not valid JSON", {
      cause: error,
    });
  }
  if (!isRecord(value)) {
    throw new BridgeConfigError(
      configPath,
      `the top level must be an object, got ${describeType(value)}`,
    );
  }
  const { config, malformedProjectLists } = inspectBridgeConfig(value);
  if (forWrite && malformedProjectLists) {
    throw new BridgeConfigError(
      configPath,
      "enabledProjects and disabledProjects must be arrays of paths, and saving now would drop the entries that are not",
    );
  }
  return config;
}
