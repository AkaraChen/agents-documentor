import path from "node:path";
import { walkForFile } from "../fs-utils.js";
import type { LanguageDetector, LanguageTarget, ScanContext } from "./types.js";

export class JsTsDetector implements LanguageDetector {
  readonly id = "js-ts" as const;

  async detect(ctx: ScanContext): Promise<LanguageTarget[]> {
    const packageJsonPaths = await walkForFile(ctx.repoRoot, "package.json");
    const uniqueDirs = new Set<string>(packageJsonPaths.map((filePath) => path.dirname(filePath)));

    const targets: LanguageTarget[] = [...uniqueDirs]
      .sort((a, b) => a.localeCompare(b))
      .map((dir) => ({
        language: this.id,
        kind: dir === ctx.repoRoot ? "repo-root" : "package",
        dir,
        isRepoRoot: dir === ctx.repoRoot,
        reason: "Detected package.json"
      }));

    if (ctx.verbose) {
      console.log(`[js-ts] found ${targets.length} package directory(ies).`);
    }

    return targets;
  }
}
