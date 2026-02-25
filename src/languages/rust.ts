import { readFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import { globby } from "globby";
import type { LanguageDetector, LanguageTarget, ScanContext } from "./types.ts";

export class RustDetector implements LanguageDetector {
  readonly id = "rust" as const;

  async detect(ctx: ScanContext): Promise<LanguageTarget[]> {
    const cargoTomls = await globby("**/Cargo.toml", {
      cwd: ctx.repoRoot,
      absolute: true,
      gitignore: true,
      ignore: [
        "**/node_modules/**",
        "**/.git/**",
        "**/dist/**",
        "**/build/**",
        "**/target/**",
        "**/.next/**",
        "**/.turbo/**"
      ]
    });
    if (cargoTomls.length === 0) {
      return [];
    }

    const cargoFilesWithContent = await Promise.all(
      cargoTomls.map(async (manifestPath) => ({
        manifestPath,
        content: await safeRead(manifestPath)
      }))
    );

    const workspaceManifests = cargoFilesWithContent
      .filter((entry) => /\[workspace\]/m.test(entry.content))
      .map((entry) => entry.manifestPath)
      .sort((a, b) => a.localeCompare(b));

    const crateDirs = new Set<string>();

    for (const workspaceManifest of workspaceManifests) {
      const memberDirs = await this.workspaceMembersFromCargoMetadata(workspaceManifest, ctx.verbose);
      for (const dir of memberDirs) {
        crateDirs.add(dir);
      }
    }

    if (crateDirs.size === 0) {
      for (const entry of cargoFilesWithContent) {
        if (/\[package\]/m.test(entry.content)) {
          crateDirs.add(path.dirname(entry.manifestPath));
        }
      }
    }

    const targets: LanguageTarget[] = [...crateDirs]
      .sort((a, b) => a.localeCompare(b))
      .map((dir) => ({
        language: this.id,
        kind: dir === ctx.repoRoot ? "repo-root" : "crate",
        dir,
        isRepoRoot: dir === ctx.repoRoot,
        reason: "Detected Cargo workspace crate"
      }));

    if (ctx.verbose) {
      console.log(`[rust] found ${targets.length} crate directory(ies).`);
    }

    return targets;
  }

  private async workspaceMembersFromCargoMetadata(
    manifestPath: string,
    verbose: boolean
  ): Promise<string[]> {
    try {
      const { stdout } = await execa("cargo", [
        "metadata",
        "--format-version",
        "1",
        "--no-deps",
        "--manifest-path",
        manifestPath
      ]);
      const parsed = JSON.parse(stdout) as {
        workspace_members?: string[];
        packages?: Array<{ id: string; manifest_path: string }>;
      };
      const members = new Set(parsed.workspace_members ?? []);
      const packageDirs = (parsed.packages ?? [])
        .filter((pkg) => members.has(pkg.id))
        .map((pkg) => path.dirname(pkg.manifest_path));
      return packageDirs;
    } catch (error) {
      if (verbose) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[rust] cargo metadata failed for ${manifestPath}: ${message}`);
      }
      return [];
    }
  }
}

async function safeRead(filePath: string): Promise<string> {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}
