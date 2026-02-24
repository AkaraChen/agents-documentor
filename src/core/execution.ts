import { access, lstat, readlink, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { execa } from "execa";
import type { AgentAdapter } from "../agents/types.js";
import type { AgentTask, TaskResult, TaskRunOptions } from "./types.js";

export async function assertAdaptersAvailable(adapters: AgentAdapter[]): Promise<void> {
  const checks = await Promise.all(adapters.map(async (adapter) => [adapter, await adapter.isAvailable()] as const));
  const missing = checks.filter(([, available]) => !available).map(([adapter]) => adapter.id);
  if (missing.length > 0) {
    throw new Error(`Missing required CLI(s): ${missing.join(", ")}`);
  }
}

export async function runTasksWithRootLast(
  tasks: AgentTask[],
  options: TaskRunOptions
): Promise<TaskResult[]> {
  const subTasks = tasks.filter((task) => !task.target.isRepoRoot);
  const rootTasks = tasks.filter((task) => task.target.isRepoRoot);

  const subResults = await runWithConcurrency(subTasks, options.concurrency, (task) =>
    runTask(task, options)
  );
  const rootResults = await Promise.all(rootTasks.map((task) => runTask(task, options)));
  return [...subResults, ...rootResults];
}

async function runTask(task: AgentTask, options: TaskRunOptions): Promise<TaskResult> {
  const prompt = task.adapter.buildPrompt({
    dir: task.target.dir,
    isRepoRoot: task.target.isRepoRoot,
    isMonorepoRoot: task.isMonorepoRoot,
    repoRoot: options.repoRoot,
    docMode: options.docMode,
    childDocIndex: task.childDocIndex
  });

  const primaryDoc = task.adapter.getPrimaryDocFile(options.docMode);
  const command = task.adapter.buildCommand(prompt, {
    verbose: options.verbose,
    outputFile: primaryDoc
  });
  const dirLabel = relPath(options.repoRoot, task.target.dir);
  const commandDisplay = `${command[0]} ${command.slice(1).join(" ")}`;
  console.log(`[${task.adapter.id}] ${dirLabel}: ${options.dryRun ? "DRY-RUN " : ""}${commandDisplay}`);

  if (options.dryRun) {
    return { ok: true, dir: task.target.dir, agent: task.adapter.id, message: "dry-run" };
  }

  const execution = await executeCommand(
    command[0],
    command.slice(1),
    task.target.dir,
    options.timeoutMs,
    options.verbose
  );
  if (!execution.ok) {
    return { ok: false, dir: task.target.dir, agent: task.adapter.id, message: execution.message };
  }

  if (task.adapter.id === "claude") {
    const markdown = execution.stdout.trim();
    if (markdown.length === 0) {
      return {
        ok: false,
        dir: task.target.dir,
        agent: task.adapter.id,
        message: "Claude returned empty stdout; cannot write documentation file."
      };
    }
    await writeFile(path.join(task.target.dir, primaryDoc), `${markdown}\n`, "utf8");
  }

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
      return { ok: false, dir: task.target.dir, agent: task.adapter.id, message: linkResult.message };
    }
  }

  return { ok: true, dir: task.target.dir, agent: task.adapter.id, message: "ok" };
}

async function executeCommand(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  streamOutput: boolean
): Promise<{ ok: boolean; message: string; stdout: string }> {
  const subprocess = execa(bin, args, {
    cwd,
    timeout: timeoutMs,
    reject: false,
    all: true
  });

  if (streamOutput && subprocess.all) {
    subprocess.all.on("data", (chunk) => {
      process.stdout.write(String(chunk));
    });
  }

  const result = await subprocess;
  if (result.exitCode === 0) {
    return { ok: true, message: "ok", stdout: result.stdout };
  }

  const message =
    result.stderr.trim() ||
    result.stdout.trim() ||
    result.all?.trim() ||
    `exit code ${String(result.exitCode)}`;
  return { ok: false, message: message.slice(0, 500), stdout: result.stdout };
}

async function ensureAgentsSymlink(
  targetDir: string,
  force: boolean,
  verbose: boolean
): Promise<{ ok: boolean; message: string }> {
  const claudePath = path.join(targetDir, "CLAUDE.md");
  const agentsPath = path.join(targetDir, "AGENTS.md");

  if (!(await exists(claudePath))) {
    return { ok: false, message: `CLAUDE.md not found in ${targetDir}` };
  }

  if (!(await exists(agentsPath))) {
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
    return { ok: false, message: "AGENTS.md exists and is not a symlink. Use --force-link-agents to replace." };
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

function relPath(root: string, dir: string): string {
  if (root === dir) {
    return ".";
  }
  return path.relative(root, dir) || ".";
}

async function runWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }

  const results: R[] = [];
  let index = 0;
  const workerCount = Math.min(concurrency, items.length);

  const runners = Array.from({ length: workerCount }, async () => {
    while (index < items.length) {
      const current = index;
      index += 1;
      const result = await worker(items[current]);
      results.push(result);
    }
  });

  await Promise.all(runners);
  return results;
}
