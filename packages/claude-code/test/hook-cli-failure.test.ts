import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "bun:test";

describe("claude hook CLI failure handling", () => {
  it("exits 0 even when the hook state directory cannot be written", async () => {
    const home = await mkdtemp(join(tmpdir(), "agent-session-bridge-hook-"));
    // A file where the state directory's parent should be makes mkdir fail.
    await writeFile(join(home, ".agent-session-bridge"), "not a directory");
    for (const input of ["{}", "not json"]) {
      const child = Bun.spawn(
        [
          process.execPath,
          join(import.meta.dirname, "../src/hook-cli.ts"),
          "stop",
        ],
        {
          env: { ...process.env, HOME: home },
          stdin: new Blob([input]),
          stdout: "ignore",
          stderr: "pipe",
        },
      );
      const stderr = await new Response(child.stderr).text();
      expect({ code: await child.exited, stderr }).toEqual({
        code: 0,
        stderr: "",
      });
    }
  });
});
