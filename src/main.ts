#!/usr/bin/env node

import { spawn, execFile } from "node:child_process";
import { access, lstat, readlink, rm, symlink } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { ClaudeCodeAdapter } from "./agents/cc.js";
import { CodexAdapter } from "./agents/codex.js";
import type { AgentAdapter, AgentId, DocMode } from "./agents/types.js";
import { JsTsDetector } from "./languages/js.js";
import { RustDetector } from "./languages/rust.js";
import type { LanguageDetector, LanguageId, LanguageTarget } from "./languages/types.js";

const execFileAsync = promisify(execFile);

interface CliOptions {
  command: "scan" | "generate";
  repo: string;
  agents: AgentId[];
  languages: LanguageId[];
  docMode: DocMode;
  dryRun: boolean;
  verbose: boolean;
  timeoutMs: number;
  concurrency: number;
  linkAgents: boolean;
  forceLinkAgents: boolean;
}

interface DirectoryTarget {
  dir: string;
  isRepoRoot: boolean;
  languages: Set<LanguageId>;
  reasons: string[];
}

interface AgentTask {
  adapter: AgentAdapter;
  target: DirectoryTarget;
  isMonorepoRoot: boolean;
  childDocIndex: string[];
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const repoRoot = await resolveRepoRoot(options.repo);

  const detectors = getDetectors(options.languages);
  const detectedTargets = await detectTargets(repoRoot, detectors, options.verbose);
  const mergedTargets = mergeTargets(repoRoot, detectedTargets);
  const isMonorepo = mergedTargets.length > 1;

  if (isMonorepo && !mergedTargets.some((t) => t.isRepoRoot)) {
    mergedTargets.unshift({
      dir: repoRoot,
      isRepoRoot: true,
      languages: new Set<LanguageId>(),
      reasons: ["Monorepo root index target"]
    });
  }

  if (options.command === "scan") {
    printScanReport(repoRoot, mergedTargets, isMonorepo);
    return;
  }

  const adapters = getAdapters(options.agents);
  await assertAdaptersAvailable(adapters);

  const tasks = buildTasks({
    repoRoot,
    targets: mergedTargets,
    adapters,
    isMonorepo,
    docMode: options.docMode,
    verbose: options.verbose
  });

  if (tasks.length === 0) {
    console.log("No generation target found.");
    return;
  }

  console.log(
    `Generating docs for ${tasks.length} task(s) across ${mergedTargets.length} directory(ies).` +
      ` monorepo=${isMonorepo} docMode=${options.docMode} dryRun=${options.dryRun}`
  );

  const results = await runWithConcurrency(
    tasks,
    options.concurrency,
    async (task) =>
      runTask(task, {
        repoRoot,
        docMode: options.docMode,
        dryRun: options.dryRun,
        timeoutMs: options.timeoutMs,
        linkAgents: options.linkAgents,
        forceLinkAgents: options.forceLinkAgents,
        verbose: options.verbose
      })
  );

  const failed = results.filter((r) => !r.ok);
  const succeeded = results.length - failed.length;
  console.log(`Completed. succeeded=${succeeded} failed=${failed.length}`);

  if (failed.length > 0) {
    for (const failure of failed) {
      console.error(`FAILED ${failure.agent}@${failure.dir}: ${failure.message}`);
    }
    process.exitCode = 1;
  }
}

function parseCliArgs(argv: string[]): CliOptions {
  let command: "scan" | "generate" = "generate";
  const first = argv[0];
  if (first === "scan" || first === "generate") {
    command = first;
    argv = argv.slice(1);
  }

  const options: CliOptions = {
    command,
    repo: process.cwd(),
    agents: ["claude"],
    languages: ["js-ts", "rust"],
    docMode: "claude",
    dryRun: false,
    verbose: false,
    timeoutMs: 5 * 60_000,
    concurrency: 2,
    linkAgents: true,
    forceLinkAgents: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--repo":
      case "-C":
        options.repo = requireValue(argv, i, arg);
        i += 1;
        break;
      case "--agents":
      case "--agent":
        options.agents = splitCsv(requireValue(argv, i, arg)) as AgentId[];
        i += 1;
        break;
      case "--languages":
      case "--language":
        options.languages = splitCsv(requireValue(argv, i, arg)) as LanguageId[];
        i += 1;
        break;
      case "--doc-mode":
        options.docMode = requireValue(argv, i, arg) as DocMode;
        i += 1;
        break;
      case "--dry-run":
        options.dryRun = true;
        break;
      case "--verbose":
        options.verbose = true;
        break;
      case "--timeout-ms":
        options.timeoutMs = Number.parseInt(requireValue(argv, i, arg), 10);
        i += 1;
        break;
      case "--concurrency":
        options.concurrency = Number.parseInt(requireValue(argv, i, arg), 10);
        i += 1;
        break;
      case "--link-agents":
        options.linkAgents = true;
        break;
      case "--no-link-agents":
        options.linkAgents = false;
        break;
      case "--force-link-agents":
        options.forceLinkAgents = true;
        break;
      case "--help":
      case "-h":
        printHelpAndExit(0);
        break;
      default:
        if (arg.startsWith("-")) {
          console.error(`Unknown option: ${arg}`);
          printHelpAndExit(1);
        }
        break;
    }
  }

  assertValidOptions(options);
  return options;
}

function assertValidOptions(options: CliOptions): void {
  const validAgents = new Set<AgentId>(["claude", "codex"]);
  const validLanguages = new Set<LanguageId>(["js-ts", "rust"]);
  const validDocModes = new Set<DocMode>(["native", "claude"]);

  if (!validDocModes.has(options.docMode)) {
    throw new Error(`Invalid --doc-mode: ${options.docMode}`);
  }

  if (options.agents.length === 0) {
    throw new Error("At least one agent must be provided.");
  }

  for (const agent of options.agents) {
    if (!validAgents.has(agent)) {
      throw new Error(`Unsupported agent: ${agent}`);
    }
  }

  for (const language of options.languages) {
    if (!validLanguages.has(language)) {
      throw new Error(`Unsupported language: ${language}`);
    }
  }

  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("timeout-ms must be a positive number.");
  }
  if (!Number.isFinite(options.concurrency) || options.concurrency <= 0) {
    throw new Error("concurrency must be a positive number.");
  }
}

function printHelpAndExit(code: number): never {
  const text = `
Usage:
  agents-documentor [scan|generate] [options]

Options:
  -C, --repo <path>            Repository path (default: cwd)
  --agents <list>              claude,codex (default: claude)
  --languages <list>           js-ts,rust (default: js-ts,rust)
  --doc-mode <mode>            native|claude (default: claude)
  --dry-run                    Print commands only
  --concurrency <n>            Number of parallel jobs (default: 2)
  --timeout-ms <ms>            Timeout per agent task (default: 300000)
  --link-agents                Auto create AGENTS.md -> CLAUDE.md symlink
  --no-link-agents             Disable symlink creation
  --force-link-agents          Replace conflicting AGENTS.md when creating link
  --verbose                    More logs
`;
  console.log(text.trim());
  process.exit(code);
}

async function resolveRepoRoot(startPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", ["rev-parse", "--show-toplevel"], {
      cwd: startPath
    });
    return stdout.trim();
  } catch {
    return path.resolve(startPath);
  }
}

function getDetectors(languages: LanguageId[]): LanguageDetector[] {
  const all: Record<LanguageId, LanguageDetector> = {
    "js-ts": new JsTsDetector(),
    rust: new RustDetector()
  };
  return languages.map((id) => all[id]);
}

function getAdapters(agents: AgentId[]): AgentAdapter[] {
  const all: Record<AgentId, AgentAdapter> = {
    claude: new ClaudeCodeAdapter(),
    codex: new CodexAdapter()
  };
  return agents.map((id) => all[id]);
}

async function detectTargets(
  repoRoot: string,
  detectors: LanguageDetector[],
  verbose: boolean
): Promise<LanguageTarget[]> {
  const results = await Promise.all(detectors.map((detector) => detector.detect({ repoRoot, verbose })));
  return results.flat();
}

function mergeTargets(repoRoot: string, languageTargets: LanguageTarget[]): DirectoryTarget[] {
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

function printScanReport(repoRoot: string, targets: DirectoryTarget[], monorepo: boolean): void {
  console.log(`repoRoot: ${repoRoot}`);
  console.log(`directories: ${targets.length}`);
  console.log(`monorepo: ${monorepo}`);
  for (const target of targets) {
    const rel = relPath(repoRoot, target.dir);
    console.log(`- ${rel} [${[...target.languages].join(",") || "meta"}]`);
  }
}

async function assertAdaptersAvailable(adapters: AgentAdapter[]): Promise<void> {
  const checks = await Promise.all(adapters.map(async (adapter) => [adapter, await adapter.isAvailable()] as const));
  const missing = checks.filter(([, available]) => !available).map(([adapter]) => adapter.id);

  if (missing.length > 0) {
    throw new Error(`Missing required CLI(s): ${missing.join(", ")}`);
  }
}

function buildTasks(params: {
  repoRoot: string;
  targets: DirectoryTarget[];
  adapters: AgentAdapter[];
  isMonorepo: boolean;
  docMode: DocMode;
  verbose: boolean;
}): AgentTask[] {
  const { repoRoot, targets, adapters, isMonorepo, docMode } = params;

  const childDocIndex = buildChildDocIndex(repoRoot, targets, adapters, docMode);
  const orderedTargets = [...targets].sort((a, b) => {
    if (a.isRepoRoot !== b.isRepoRoot) {
      return Number(a.isRepoRoot) - Number(b.isRepoRoot);
    }
    return a.dir.localeCompare(b.dir);
  });

  const tasks: AgentTask[] = [];
  for (const target of orderedTargets) {
    for (const adapter of adapters) {
      tasks.push({
        adapter,
        target,
        isMonorepoRoot: isMonorepo && target.isRepoRoot,
        childDocIndex: target.isRepoRoot ? childDocIndex : []
      });
    }
  }
  return tasks;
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

async function runTask(
  task: AgentTask,
  options: {
    repoRoot: string;
    docMode: DocMode;
    dryRun: boolean;
    timeoutMs: number;
    linkAgents: boolean;
    forceLinkAgents: boolean;
    verbose: boolean;
  }
): Promise<{ ok: boolean; dir: string; agent: AgentId; message: string }> {
  const prompt = task.adapter.buildPrompt({
    dir: task.target.dir,
    isRepoRoot: task.target.isRepoRoot,
    isMonorepoRoot: task.isMonorepoRoot,
    repoRoot: options.repoRoot,
    docMode: options.docMode,
    childDocIndex: task.childDocIndex
  });

  const command = task.adapter.buildCommand(prompt);
  const dirLabel = relPath(options.repoRoot, task.target.dir);
  const commandDisplay = `${command[0]} ${command.slice(1).join(" ")}`;
  console.log(`[${task.adapter.id}] ${dirLabel}: ${options.dryRun ? "DRY-RUN " : ""}${commandDisplay}`);

  if (options.dryRun) {
    return { ok: true, dir: task.target.dir, agent: task.adapter.id, message: "dry-run" };
  }

  const execution = await runCommand(command[0], command.slice(1), task.target.dir, options.timeoutMs);
  if (!execution.ok) {
    return {
      ok: false,
      dir: task.target.dir,
      agent: task.adapter.id,
      message: execution.message
    };
  }

  const primaryDoc = task.adapter.getPrimaryDocFile(options.docMode);
  if (
    options.linkAgents &&
    primaryDoc === "CLAUDE.md" &&
    (options.docMode === "claude" || task.adapter.id === "claude")
  ) {
    const linkResult = await ensureAgentsSymlink(
      task.target.dir,
      options.forceLinkAgents,
      options.verbose
    );
    if (!linkResult.ok) {
      return {
        ok: false,
        dir: task.target.dir,
        agent: task.adapter.id,
        message: linkResult.message
      };
    }
  }

  return { ok: true, dir: task.target.dir, agent: task.adapter.id, message: "ok" };
}

async function runCommand(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<{ ok: boolean; message: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { cwd, env: process.env });
    const out: string[] = [];
    const err: string[] = [];

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      resolve({ ok: false, message: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout.on("data", (chunk) => out.push(String(chunk)));
    child.stderr.on("data", (chunk) => err.push(String(chunk)));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ ok: false, message: error.message });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ ok: true, message: "ok" });
        return;
      }

      const stderr = err.join("").trim();
      const stdout = out.join("").trim();
      const combined = stderr || stdout || `exit code ${String(code)}`;
      resolve({ ok: false, message: combined.slice(0, 500) });
    });
  });
}

async function ensureAgentsSymlink(
  targetDir: string,
  force: boolean,
  verbose: boolean
): Promise<{ ok: boolean; message: string }> {
  const claudePath = path.join(targetDir, "CLAUDE.md");
  const agentsPath = path.join(targetDir, "AGENTS.md");

  const hasClaude = await exists(claudePath);
  if (!hasClaude) {
    return { ok: false, message: `CLAUDE.md not found in ${targetDir}` };
  }

  const hasAgents = await exists(agentsPath);
  if (!hasAgents) {
    await symlink("CLAUDE.md", agentsPath);
    return { ok: true, message: "created" };
  }

  const agentsStat = await lstat(agentsPath);
  if (agentsStat.isSymbolicLink()) {
    const linkTarget = await readlink(agentsPath);
    const resolvedTarget = path.resolve(targetDir, linkTarget);
    if (resolvedTarget === claudePath) {
      return { ok: true, message: "already-linked" };
    }

    if (!force) {
      return {
        ok: false,
        message: `AGENTS.md already links to ${linkTarget}. Use --force-link-agents to replace.`
      };
    }

    await rm(agentsPath, { force: true });
    await symlink("CLAUDE.md", agentsPath);
    return { ok: true, message: "relinked" };
  }

  if (!force) {
    return {
      ok: false,
      message: "AGENTS.md exists and is not a symlink. Use --force-link-agents to replace."
    };
  }

  await rm(agentsPath, { force: true });
  await symlink("CLAUDE.md", agentsPath);
  if (verbose) {
    console.warn(`Replaced regular AGENTS.md with symlink in ${targetDir}`);
  }
  return { ok: true, message: "replaced-with-symlink" };
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  let index = 0;

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const current = index;
      index += 1;
      if (current >= items.length) {
        return;
      }
      const result = await worker(items[current]);
      results.push(result);
    }
  });

  await Promise.all(runners);
  return results;
}

function requireValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (!value || value.startsWith("-")) {
    throw new Error(`Expected value after ${flag}`);
  }
  return value;
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function relPath(root: string, dir: string): string {
  if (root === dir) {
    return ".";
  }
  return path.relative(root, dir) || ".";
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(message);
  process.exitCode = 1;
});
