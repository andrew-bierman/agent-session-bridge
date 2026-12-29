import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import rootPackage from "../../../package.json";

const root = join(import.meta.dir, "..", "..", "..");

// Files that tell a person or a container which package scripts to run.
// docs/plans is left out on purpose: it records what was true when written.
const documents = [
  "Dockerfile",
  "CONTRIBUTING.md",
  "RELEASE.md",
  "TESTING.md",
  "README.md",
  "containers/README.md",
];

const BUN_RUN = /\bbun run\s+(?:--\S+\s+)*([A-Za-z0-9][\w:./-]*)/g;

/** Script names used as `bun run <name>`; `bun run <file>` is not a script. */
function bunRunScripts(text: string): string[] {
  return [...text.matchAll(BUN_RUN)]
    .map((match) => match[1]!.replace(/[.:]+$/, ""))
    .filter((name) => !/[./]/.test(name));
}

const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("documented package scripts", () => {
  it("extracts script names from commands and prose, not file paths", () => {
    expect(
      bunRunScripts(
        [
          'CMD ["sh", "-c", "bun check . && bun run build && bun test"]',
          "- Run `bun run release:check`",
          "Finish with bun run fixture:validate.",
          "bun run --silent lint",
          "bun run scripts/containers/build.ts",
          "bun test",
        ].join("\n"),
      ),
    ).toEqual(["build", "release:check", "fixture:validate", "lint"]);
  });

  it("finds commands to check", () => {
    expect(
      documents.flatMap((path) => bunRunScripts(read(path))).length,
    ).toBeGreaterThan(0);
  });

  it.each(documents)("%s only runs scripts package.json defines", (path) => {
    const defined = Object.keys(rootPackage.scripts);
    const missing = bunRunScripts(read(path)).filter(
      (name) => !defined.includes(name),
    );
    expect(missing).toEqual([]);
  });
});
