export interface CliCommandHelp {
  name: string;
  usage: string;
  summary: string;
}

export const cliCommands: readonly CliCommandHelp[] = [
  {
    name: "setup",
    usage: "setup [--global] [--cwd DIR] [--dry-run]",
    summary: "Install the Pi, Claude Code, and Codex integration",
  },
  {
    name: "enable",
    usage: "enable [--global] [--cwd DIR] [--dry-run]",
    summary: "Turn sync on for this project, or for all projects",
  },
  {
    name: "disable",
    usage: "disable [--global] [--cwd DIR] [--dry-run]",
    summary: "Turn sync off for this project, or for all projects",
  },
  {
    name: "uninstall",
    usage: "uninstall [--purge] [--dry-run]",
    summary: "Remove the integration; --purge also deletes the runtime",
  },
  {
    name: "doctor",
    usage: "doctor [--cwd DIR]",
    summary: "Check config, integrations, hooks, and registry links",
  },
  {
    name: "repair",
    usage: "repair [BRIDGE_SESSION_ID] [--cwd DIR] [--dry-run]",
    summary: "Clean up mirrored Pi and Claude Code session files",
  },
  {
    name: "import",
    usage:
      "import [--latest | --all] [--tool pi|claude|codex] [--cwd DIR] [--dry-run]",
    summary: "Backfill sessions from the other tools",
  },
  {
    name: "list",
    usage: "list",
    summary: "Show registry conversations (default with no command)",
  },
  {
    name: "audit",
    usage: "audit",
    summary: "Print the registry as JSON",
  },
  {
    name: "link",
    usage: "link BRIDGE_SESSION_ID PROJECT_KEY [--dry-run]",
    summary: "Link a bridge session to a project",
  },
  {
    name: "import-project",
    usage: "import-project PROJECT_KEY",
    summary: "Print the bridge session linked to a project",
  },
  {
    name: "import-opencode",
    usage:
      "import-opencode (FILE... | --database DB [SESSION_ID...]) [--tool pi|claude|codex] [--target-cwd DIR] [--dry-run]",
    summary: "Import OpenCode sessions into another tool",
  },
  {
    name: "seed-opencode",
    usage:
      "seed-opencode codex|claude|pi (FILE DB | FILE... --database DB | FILE... --dry-run) [--from-list JSON] [--target-cwd DIR] [--allow-incomplete-tools]",
    summary: "Create OpenCode sessions from native transcripts",
  },
  {
    name: "sync-opencode",
    usage: "sync-opencode (SESSION_ID DB | --all DB) [--outbound-only]",
    summary: "Exchange new turns with linked OpenCode sessions",
  },
  {
    name: "return-to-opencode",
    usage: "return-to-opencode CODEX_SESSION_ID DB",
    summary: "Send Codex turns back to the linked OpenCode session",
  },
  {
    name: "help",
    usage: "help",
    summary: "Show this help (also --help, -h)",
  },
];

export function usageLines(): string[] {
  return [
    "Usage: agent-session-bridge <command> [options]",
    "",
    "Commands:",
    ...cliCommands.flatMap(({ usage, summary }) => [
      `  ${usage}`,
      `      ${summary}`,
    ]),
    "",
    "Options:",
    "  -h, --help",
    "      Show this help without running a command",
    "  -V, --version",
    "      Print the version",
  ];
}
