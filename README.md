# Agent Session Bridge

[![CI](https://github.com/bohdanpodvirnyi/agent-session-bridge/actions/workflows/ci.yml/badge.svg)](https://github.com/bohdanpodvirnyi/agent-session-bridge/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![npm version](https://img.shields.io/npm/v/agent-session-bridge.svg)](https://www.npmjs.com/package/agent-session-bridge)

Local-first session portability for Pi, Claude Code, and Codex.

`agent-session-bridge` mirrors resumable conversations between the three local coding agents so you can start in one tool, switch tools in the same folder, and keep going from the same thread.

![Agent Session Bridge demo](./docs/images/demo-three-agents-v2.png)

https://github.com/user-attachments/assets/d1b151a4-78e9-42ef-98ee-bb5045809f51

## Why

Each agent stores sessions in a different place and in a different format:

- Pi uses session trees in `~/.pi/agent/sessions`
- Claude Code uses JSONL transcripts in `~/.claude/projects`
- Codex uses rollout event logs in `~/.codex/sessions`

This project sits between them and keeps those local stores in sync.

The goal is simple:

1. talk to Pi in a repo
2. open Claude Code or Codex in that same repo
3. resume the same conversation instead of starting over

## What Makes It Different

This repo is not a session viewer, a skills sync, or a live agent-to-agent bridge.

It is focused on one job:

- parse native session formats
- convert them into the other tools' native formats
- keep replay-safe mirror state on disk
- repair older imported sessions when history got messy

The distinctive angle is `local-first durability`.

- The bridge writes directly into each tool's own session store.
- The CLI installs self-contained runtime assets into `~/.agent-session-bridge/runtime`.
- Sync, repair, and validation are all built around real local agent behavior.

## Install

The bridge runs on [Bun](https://bun.com) (1.4.6 or newer) straight from its
TypeScript source: there is no build step and no Node runtime requirement. The
hooks it installs into Claude Code and Codex run `bun`, so `bun` must be on the
`PATH` those tools use.

```bash
bunx agent-session-bridge setup
bunx agent-session-bridge doctor
```

Or install globally:

```bash
bun add -g agent-session-bridge
agent-session-bridge setup
agent-session-bridge doctor
```

Tarball flow also works if you want to test an unpublished local build:

```bash
bun pm pack
bunx --package ./agent-session-bridge-0.1.2.tgz agent-session-bridge setup
bunx --package ./agent-session-bridge-0.1.2.tgz agent-session-bridge doctor
```

Local checkout flow:

```bash
git clone https://github.com/bohdanpodvirnyi/agent-session-bridge.git
cd agent-session-bridge

bun install
bun bin/agent-session-bridge setup
bun bin/agent-session-bridge doctor
```

## CLI

Main commands:

- `setup`: install Pi, Claude Code, and Codex integration for the current repo
- `enable`: enable sync for the current repo or globally
- `disable`: turn sync off for the current repo, or everywhere with `--global`
- `uninstall`: remove the bridge from Pi, Claude Code, and Codex settings
- `doctor`: read-only health check for bridge config, installed integrations, hook status, and registry links for the current repo
- `repair`: rewrite already-existing mirrored Pi or Claude session files for the current repo when imported history needs cleanup
- `import`: backfill foreign sessions into selected target tools with `--latest` or `--all`
- `list`: show registry conversations
- `audit`: dump the local bridge registry
- `help`: show every command and its options (also `--help`); `--version` prints the version

Examples:

```bash
agent-session-bridge setup
agent-session-bridge enable --global
agent-session-bridge doctor
agent-session-bridge repair
agent-session-bridge import --tool codex --all
```

### Command Semantics

- `setup` merges its hooks into the existing Claude Code and Codex hook files and leaves other tools' hooks in place.
- `setup` and `enable` keep a global opt-in global when run inside one repo.
- `disable` on the only enabled repo turns sync off entirely, because an empty `enabledProjects` list means every project.
- `doctor` does not import, repair, or create links.
- `doctor` reports bridge registry conversations linked to the current repo, not the total number of raw session files on disk.
- `repair` only cleans mirrored Pi and Claude session files that already exist for the current repo.
- `repair` does not backfill old sessions, discover missing sessions, or create new bridge links.
- `import --latest` imports the single best foreign-session candidate for the repo into the selected target tool.
- `import --all` is the one-shot backfill command. It imports original foreign-session candidates for the repo into the selected target tool. Bridge-created mirrors are excluded from bulk source discovery; ongoing sync picks up turns added to those mirrors.
- Add `--dry-run` to preview the latest candidate or count bulk candidate routes without writing to any session store or the registry.

Typical recovery flow:

1. Run `agent-session-bridge doctor` to confirm setup, config, and hook health.
2. Run `agent-session-bridge import --tool <target> --all` to backfill older sessions into a target tool.
3. Run `agent-session-bridge repair` only if imported Pi or Claude transcripts need cleanup afterward.

### Removing the Bridge

To pause sync and keep the integration installed, run `disable` in a repo, or
`disable --global` for all of them. `enable` turns it back on.

To remove the integration:

```bash
agent-session-bridge uninstall --dry-run
agent-session-bridge uninstall --purge
```

`uninstall` removes the bridge hooks from `~/.claude/settings.json` and
`~/.codex/hooks.json`, and the bridge package from
`~/.pi/agent/settings.json`. Other tools' entries stay. `--purge` also deletes
`~/.agent-session-bridge/runtime`. The bridge config, the registry, and all
session files are kept, so running `setup` again picks up where you left off.
Restart the three agents afterward so they reload their settings.

## How It Works

At a high level:

1. detect a source session from Pi, Claude Code, or Codex
2. normalize it into a shared internal message model
3. write compatible mirror entries into the target tool stores
4. track offsets and mirror identities in a local registry
5. prevent replay loops and repair malformed historical imports

Runtime state lives under:

- `~/.agent-session-bridge/config.json`
- `~/.agent-session-bridge/registry.json`
- `~/.agent-session-bridge/runtime/`

## Repo Layout

Top-level packages:

- `packages/core`: parsers, converters, registry, config, sync, dedupe, repair helpers
- `packages/cli`: install, doctor, import, repair, audit, and setup commands
- `packages/pi`: Pi integration surface
- `packages/claude-code`: Claude Code integration surface
- `packages/codex`: Codex integration surface
- `packages/daemon`: optional backfill and filesystem-driven helpers

Reference material:

- [examples/config/global.json](./examples/config/global.json)
- [examples/config/project-allowlist.json](./examples/config/project-allowlist.json)
- [examples/flows/three-agent-loop.md](./examples/flows/three-agent-loop.md)
- [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)
- [docs/HOOKS.md](./docs/HOOKS.md)
- [docs/TROUBLESHOOTING.md](./docs/TROUBLESHOOTING.md)
- [TESTING.md](./TESTING.md)
- [CONTRIBUTING.md](./CONTRIBUTING.md)

## Validation

This repo includes:

- parser and converter unit tests
- file-level end-to-end coverage
- temp-home integration tests
- real-command E2E coverage against installed `pi`, `claude`, and `codex`

Run the standard suite:

```bash
bun test
bun check .
bun run fixture:validate
bun fmt --check
```

Run the real-agent suite:

```bash
bun test:real-agents
```

Or the hermetic container tier, with real tools and scripted model responses
(needs podman or docker; see [containers/README.md](./containers/README.md)):

```bash
bun run test:containers
```

## Examples

Config examples live in [examples/config](./examples/config).

The demo loop in [examples/flows/three-agent-loop.md](./examples/flows/three-agent-loop.md) shows the intended flow:

1. start a conversation in Pi
2. resume it in Claude Code
3. continue it in Codex
4. come back to Pi and keep going

## Current Limitations

- Older imported transcripts can still need `repair` if they were created by earlier bridge versions.
- Some legacy Codex imports can still emit orphan-output warnings during resume.
- Public API and config shape may still evolve as the project hardens.

### Import an OpenCode session

Export a session with OpenCode v2, then import it into a Bridge-managed mirror:

```sh
opencode session export --standalone SESSION_ID > session.json
agent-session-bridge import-opencode session.json --tool codex
```

Pass multiple JSON files to import a batch. Add `--dry-run` to check
transcript content and project directories without writing session files.
Files are processed in argument order. The command reports a rejection by
argument number, continues through the batch, and returns a nonzero status if
any file was rejected. A preview does not check destination conflicts.

For a copied OpenCode 2.3.0 or 2.3.2 database, preview all native sessions
without generating individual export files:

```sh
agent-session-bridge import-opencode --database /path/to/copy.db --dry-run
```

Add one or more OpenCode session IDs to preview or import a selected batch.
Remove `--dry-run` to write native mirrors. The OpenCode database is opened
read-only. Sessions with no importable messages are reported individually.
New mirrors in another harness receive the original conversation when
creating them from a seeded OpenCode session.

Use a fresh export of the same session to pick up new text messages. Identical
exports do not duplicate messages. Settled tool calls with text results are
carried as historical text, so the receiving client can read them without
replaying them as tool calls. Synthetic records and completed compaction
summaries are carried as labeled historical text, along with finished shell
records and project-location changes. Failed assistant turns retain partial
text and receive a marker. Failed compactions receive a marker as well.
Detected user and tool attachments receive a marker while
the attachment stays in OpenCode. OpenCode system records are omitted and
counted in the report. Provider reasoning is omitted. Shortened or edited
exports and unsettled calls are rejected. This command
imports from OpenCode without writing to its store. For a session whose
original project is gone, pass `--target-cwd /path/to/existing/project` to
place its native mirror in that directory. Future imports reuse that location.

To rehearse the return path on a disposable OpenCode 2.3.0 or 2.3.2
database, finish a text turn in the linked Codex mirror and stop both
clients before running:

```sh
agent-session-bridge return-to-opencode CODEX_SESSION_ID /path/to/copied/opencode.db
```

Bridge appends to the linked OpenCode session ID, skips identical retries,
and refuses divergent histories. To switch back to Codex, export the OpenCode
session again and repeat the import into the linked Codex mirror. Bridge
skips the returned turns already in Codex. This is a manual text-only handoff.

For a linked or new OpenCode text session, the same command can handle both
directions on a disposable or backed-up store. Stop both clients before sync:

```sh
agent-session-bridge sync-opencode OPENCODE_SESSION_ID /path/to/opencode.db
```

To make one pass over the active linked sessions, run:

```sh
agent-session-bridge sync-opencode --all /path/to/opencode.db
```

A conflict is reported per session. The pass continues with the other
links and exits with status 1 if any link is rejected. Add
`--outbound-only` to send new turns to OpenCode without writing native
transcript files. This mode requires a link tied to the selected database
and refuses to send if OpenCode has advanced independently.

The command creates or updates the Codex mirror when OpenCode is ahead, or
returns pending Codex text turns when OpenCode is unchanged. If both sides
have new turns, it refuses the sync and leaves both histories intact.

Bridge holds the registry write lock across both directions of a sync pass.
Overlapping bridge writers using that registry are rejected. If a process is killed, it can leave an empty
`registry.json.write-lock` directory beside the registry. Check that no
Bridge writer is running and inspect the registry and affected mirrors
before clearing a stale lock. An interrupted import can leave partially
written mirrors even though the registry was never updated.

To create a native OpenCode session from a Codex, Claude Code, or
Pi transcript, run this from the intended project directory against a
disposable OpenCode 2.3.0 or 2.3.2 database:

```sh
agent-session-bridge seed-opencode codex /path/to/rollout.jsonl /path/to/opencode.db
```

Preview a batch of transcripts without opening an OpenCode database or
writing to the registry:

```sh
agent-session-bridge seed-opencode codex /path/to/rollout-*.jsonl --dry-run
```

The preview lists eligible sessions and rejection reasons and exits with
status 1 if any candidate is rejected.

Apply a batch against a disposable database copy using the project directory
recorded in each transcript:

```sh
agent-session-bridge seed-opencode codex /path/to/rollout-*.jsonl --database /path/to/copy.db
```

For an archive that exceeds the shell argument limit, use
`--from-list /path/to/transcripts.json` in place of positional transcript
paths. The file must be a JSON array of paths. Relative paths are resolved
from the working directory. Both preview and batch import accept this flag.

Each candidate is verified independently. Use `--target-cwd DIRECTORY` to
provide a fallback for transcripts whose original project no longer exists.
A batch rejects distinct files claiming the same native session ID before
importing either claim. It continues with the other candidates and returns
status 1 if any candidate is rejected.

Use `claude` or `pi` for those transcript formats. The command verifies the
import by exporting the native session. An identical retry reuses the same
ID. Changed source history is rejected if the mirror already exists. Seeding
links the original Codex, Claude Code, or Pi transcript by its native ID.
It preserves settled tool calls and results as historical text. Append
`--allow-incomplete-tools` to preview or import older transcripts that contain
unmatched or ambiguous calls or results. In those imports, tool records are
labeled as unverified historical text. Ongoing sync still waits for a complete
pair in newly appended tool history. Detected image attachments, reasoning,
and empty messages are marked in the imported transcript. Image payloads
and reasoning text stay in the original transcript.
Run `sync-opencode` with the ID printed by the seed command to exchange new
text turns and settled tool history with that transcript. A changed seed prefix or independent turns
on both sides stop sync.

Compressed Codex rollouts can seed OpenCode. The bridge refuses to append
new turns directly to the compressed file. If a writable sibling rollout
appears at the same path without the `.zst` suffix, sync checks its native
ID and history prefix before following it.
