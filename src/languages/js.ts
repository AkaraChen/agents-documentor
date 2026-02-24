import path from "node:path";
import { globby } from "globby";
import type { LanguageDetector, LanguageTarget, ScanContext } from "./types.js";

export class JsTsDetector implements LanguageDetector {
  readonly id = "js-ts" as const;

  async detect(ctx: ScanContext): Promise<LanguageTarget[]> {
    const packageJsonPaths = await globby("**/package.json", {
      cwd: ctx.repoRoot,
      absolute: true,
      gitignore: true,
      ignore: [
        "**/node_modules/**",
        "**/.git/**",
        "**/dist/**",
        "**/build/**",
        "**/coverage/**",
        "**/.next/**",
        "**/.turbo/**"
      ]
    });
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
