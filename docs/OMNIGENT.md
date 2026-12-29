# Omnigent sessions in native Codex and Claude Code

Omnigent keeps its sessions in its own data directory, so `codex resume` and
Claude Code do not see them. Two scripts copy that history into the native
stores:

- `scripts/omnigent-codex-sync.ts` copies the Codex rollouts in Omnigent's
  private per-session homes into your Codex home.
- `scripts/omnigent-chat-export.ts` converts conversations in Omnigent's
  `chat.db`, sub-agents included, into Codex or Claude Code sessions.

Use the sync script for sessions Omnigent ran through its native Codex bridge:
it copies the real rollout. Use the export script for sessions without that
bridge, above all spec-defined sub-agents, whose history exists only in
`chat.db`.

The storage layout both scripts expect was verified against Omnigent 0.23.0.

## Requirements

- `bun` and the `sqlite3` command-line tool on `PATH`
- A checkout of this repository. The scripts are not part of the published
  package, so `bunx agent-session-bridge` does not provide them.
- For a Codex target, an existing Codex home that contains a `state_N.sqlite`
  database. Sessions are indexed there so that `codex resume` lists them.

Run the commands below from the root of the checkout.

## Shared behavior

- **Dry run by default.** Without `--apply` a script prints what it would do and
  writes nothing.
- **Omnigent's data is only read.** `chat.db` is opened with `sqlite3 -readonly`,
  and source rollouts are left untouched.
- **Codex state is backed up.** With `--apply` and a Codex target, the newest
  `state_N.sqlite` is copied to `state_N.sqlite.bak-<timestamp>` in the Codex
  home, together with its `-wal` and `-shm` files when present. The sync script
  does this on every `--apply` run, the export script only when it has something
  to export. Old backups are not removed.
- **Existing sessions are never overwritten.** Running a script again adds only
  what is missing. It also means that turns added in Omnigent after a session
  was copied are not carried over.
- **The data directory** is `--omnigent-data`, else `$OMNIGENT_DATA_DIR`, else
  `~/.omnigent`.
- **The Codex home** is `--codex-home`, else `~/.codex`. `$CODEX_HOME` is not
  read. The directory must be named `.codex`: sessions are always indexed in the
  `.codex` directory of its parent.

## Sync native Codex sessions

```bash
bun scripts/omnigent-codex-sync.ts           # preview
bun scripts/omnigent-codex-sync.ts --apply   # copy and index
```

- `--omnigent-data <dir>`: Omnigent data directory
- `--codex-home <dir>`: Codex home to copy into
- `--sub-agents-only`: only sessions that `chat.db` records as sub-agents. If
  `chat.db` cannot be read, nothing matches.
- `--model-provider <id>`: provider for the copies, default `openai`
- `--apply`: write the changes

This script does not check for missing flag values, so make sure each flag that
takes a value has one.

**Run it at least weekly.** Omnigent prunes an inactive bridge directory
(`<data dir>/codex-native/<hash>`) 7 days after its last activity, and the
private rollout goes with it.

**Provider retargeting.** Omnigent runs bridged Codex through its own
`omnigent_provider`, which plain Codex does not have configured and so refuses
to resume. The copy names `--model-provider` instead. Only the fields that
record that provider change; a rollout from any other provider is copied as is.

**Re-runs repair the index.** A rollout that is already present is left alone but
indexed again, so a run whose index step failed is fixed by running it again.
The script exits with status 1 if any session could not be indexed.

## Export conversations from chat.db

```bash
# Preview every sub-agent as a Codex session
bun scripts/omnigent-chat-export.ts --target codex --sub-agents-only

# Export one conversation to Claude Code
bun scripts/omnigent-chat-export.ts --target claude --conversation <id> --apply
```

- `--target codex|claude`: required
- `--omnigent-data <dir>`: Omnigent data directory
- `--conversation <id>`: export only this conversation. Repeat it for more; ids
  work with or without dashes. It takes precedence over `--sub-agents-only`.
- `--sub-agents-only`: export only sub-agent conversations
- `--cwd <dir>`: working directory to record for every exported session
- `--codex-home <dir>`: Codex home to write to
- `--claude-home <dir>`: directory that contains `.claude`, default your home
  directory
- `--apply`: write the changes

With neither `--conversation` nor `--sub-agents-only`, every conversation is
selected. Conversations without messages are skipped.

**Working directory.** Without `--cwd` a session gets the workspace Omnigent
recorded, or the directory you run the script from if there is none. Claude Code
stores sessions by working directory, so pass the same `--cwd` on re-runs;
a different one creates a second copy.

**Session ids** derive from the conversation id, which is how a re-run finds an
earlier export.

**Tool calls** are exported with their results. A call that Omnigent recorded no
output for gets a placeholder error result that says so, because a session with
an unanswered call is rejected on resume.

**Exit status** is 2 for a missing or invalid `--target` or a flag without its
value, and 1 if a requested conversation is not in `chat.db` or a Codex session
was written but not indexed.

## Troubleshooting

- **`0 conversations` or `0 rollouts found`**: check the data directory. The
  export script also reports 0 when `chat.db` cannot be read or `sqlite3` is not
  installed.
- **An `indexed:` line with `"indexed":false,"reason":"missing-db"`**: the
  `.codex` directory has no `state_N.sqlite`. `missing-schema` means its
  `threads` table could not be read. `"indexed":false` with no reason means the
  row was not there after the write, for example because the database stayed
  locked.
- **The export script wrote a rollout but did not index it**: running it again
  skips the existing file without indexing it, although the message suggests a
  retry. Fix the cause, delete the rollout that run wrote, then run it again.
  The file is under `<codex home>/sessions/YYYY/MM/DD` and is named
  `rollout-<time>-<session id>.jsonl`, with the session id from that run's
  `export -> codex <session id>` line.
