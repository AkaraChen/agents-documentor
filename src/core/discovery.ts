import path from "node:path";
import { execa } from "execa";
import { ClaudeCodeAdapter } from "../agents/cc.ts";
import { CodexAdapter } from "../agents/codex.ts";
import { GeminiAdapter } from "../agents/gemini.ts";
import type { AgentAdapter, AgentId, DocMode } from "../agents/types.ts";
import { JsTsDetector } from "../languages/js.ts";
import { RustDetector } from "../languages/rust.ts";
import type { LanguageDetector, LanguageId, LanguageTarget } from "../languages/types.ts";
import type { AgentTask, DirectoryTarget } from "./types.ts";

export async function resolveRepoRoot(startPath: string): Promise<string> {
  try {
    const { stdout } = await execa("git", ["rev-parse", "--show-toplevel"], { cwd: startPath });
    return stdout.trim();
  } catch {
    return path.resolve(startPath);
  }
}

export function getDetectors(languages: LanguageId[]): LanguageDetector[] {
  const all: Record<LanguageId, LanguageDetector> = {
    "js-ts": new JsTsDetector(),
    rust: new RustDetector()
  };
  return languages.map((id) => all[id]);
}

export function getAdapters(agents: AgentId[]): AgentAdapter[] {
  const all: Record<AgentId, AgentAdapter> = {
    claude: new ClaudeCodeAdapter(),
    codex: new CodexAdapter(),
    gemini: new GeminiAdapter()
  };
  return agents.map((id) => all[id]);
}

export async function detectTargets(
  repoRoot: string,
  detectors: LanguageDetector[],
  verbose: boolean
): Promise<LanguageTarget[]> {
  const results = await Promise.all(detectors.map((detector) => detector.detect({ repoRoot, verbose })));
  return results.flat();
}

export function mergeTargets(repoRoot: string, languageTargets: LanguageTarget[]): DirectoryTarget[] {
  const merged = new Map<string, DirectoryTarget>();

  for (const target of languageTargets) {
    const existing = merged.get(target.dir);
    if (!existing) {
      merged.set(target.dir, {
        dir: target.dir,
        isRepoRoot: target.dir === repoRoot || target.isRepoRoot,
        languages: new Set([target.language]),
        reasons: [target.reason]
      });
      continue;
    }
    existing.languages.add(target.language);
    existing.reasons.push(target.reason);
    existing.isRepoRoot = existing.isRepoRoot || target.isRepoRoot;
  }

  return [...merged.values()].sort((a, b) => a.dir.localeCompare(b.dir));
}

export function ensureMonorepoRootTarget(
  repoRoot: string,
  targets: DirectoryTarget[],
  isMonorepo: boolean
): DirectoryTarget[] {
  if (!isMonorepo || targets.some((target) => target.isRepoRoot)) {
    return targets;
  }

  return [
    {
      dir: repoRoot,
      isRepoRoot: true,
      languages: new Set<LanguageId>(),
      reasons: ["Monorepo root index target"]
    },
    ...targets
  ];
}

export function printScanReport(repoRoot: string, targets: DirectoryTarget[], monorepo: boolean): void {
  console.log(`repoRoot: ${repoRoot}`);
  console.log(`directories: ${targets.length}`);
  console.log(`monorepo: ${monorepo}`);
  for (const target of targets) {
    const rel = relPath(repoRoot, target.dir);
    console.log(`- ${rel} [${[...target.languages].join(",") || "meta"}]`);
  }
}

export function buildTasks(params: {
  repoRoot: string;
  targets: DirectoryTarget[];
  adapters: AgentAdapter[];
  isMonorepo: boolean;
  docMode: DocMode;
}): AgentTask[] {
  const { repoRoot, targets, adapters, isMonorepo, docMode } = params;
  const childDocIndex = buildChildDocIndex(repoRoot, targets, adapters, docMode);

  const orderedTargets = [...targets].sort((a, b) => {
    if (a.isRepoRoot !== b.isRepoRoot) {
      return Number(a.isRepoRoot) - Number(b.isRepoRoot);
    }
    return a.dir.localeCompare(b.dir);
  });

  return orderedTargets.flatMap((target) =>
    adapters.map((adapter) => ({
      adapter,
      target,
      isMonorepoRoot: isMonorepo && target.isRepoRoot,
      childDocIndex: target.isRepoRoot ? childDocIndex : []
    }))
  );
}

function buildChildDocIndex(
  repoRoot: string,
  targets: DirectoryTarget[],
  adapters: AgentAdapter[],
  docMode: DocMode
): string[] {
  const paths = new Set<string>();

  for (const target of targets) {
    if (target.isRepoRoot) {
      continue;
    }
    if (docMode === "claude") {
      paths.add(path.posix.join(relPath(repoRoot, target.dir), "CLAUDE.md"));
      continue;
    }
    for (const adapter of adapters) {
      paths.add(path.posix.join(relPath(repoRoot, target.dir), adapter.getPrimaryDocFile(docMode)));
    }
  }

  return [...paths].sort((a, b) => a.localeCompare(b));
}

function relPath(root: string, dir: string): string {
  if (root === dir) {
    return ".";
  }
  return path.relative(root, dir) || ".";
}
