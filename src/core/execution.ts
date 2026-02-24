import { access, lstat, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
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
  const primaryDocPath = path.join(task.target.dir, primaryDoc);
  const command = task.adapter.buildCommand(prompt, {
    verbose: options.verbose,
    outputFile: primaryDoc
  });
  const dirLabel = relPath(options.repoRoot, task.target.dir);
  const commandDisplay = formatCommandDisplay(command);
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
    if (task.adapter.id === "claude" && (await hasUsableDocFile(primaryDocPath, primaryDoc))) {
      if (options.verbose) {
        console.warn(
          `[claude] ${dirLabel}: process ended with "${execution.message}" but usable ${primaryDoc} exists; continuing.`
        );
      }
    } else {
      return { ok: false, dir: task.target.dir, agent: task.adapter.id, message: execution.message };
    }
  }

  if (task.adapter.id === "claude") {
    if (await exists(primaryDocPath)) {
      const current = await readFile(primaryDocPath, "utf8");
      const markdown = sanitizeGeneratedMarkdown(current).trim();
      if (markdown.length === 0) {
        return {
          ok: false,
          dir: task.target.dir,
          agent: task.adapter.id,
          message: `${primaryDoc} is empty after Claude execution.`
        };
      }
      if (primaryDoc === "CLAUDE.md" && !/^#\s*CLAUDE\.md\b/im.test(markdown)) {
        return {
          ok: false,
          dir: task.target.dir,
          agent: task.adapter.id,
          message: `${primaryDoc} is not valid markdown content (missing '# CLAUDE.md' heading).`
        };
      }
      const normalized = `${markdown}\n`;
      if (current !== normalized) {
        await writeFile(primaryDocPath, normalized, "utf8");
      }
    } else {
      const markdown = sanitizeGeneratedMarkdown(extractClaudeMarkdown(execution.stdout)).trim();
      if (markdown.length === 0) {
        return {
          ok: false,
          dir: task.target.dir,
          agent: task.adapter.id,
          message: "Claude returned empty stdout and did not create documentation file."
        };
      }
      if (primaryDoc === "CLAUDE.md" && !/^#\s*CLAUDE\.md\b/im.test(markdown)) {
        return {
          ok: false,
          dir: task.target.dir,
          agent: task.adapter.id,
          message: "Claude output is not full CLAUDE.md markdown (missing '# CLAUDE.md' heading)."
        };
      }
      await writeFile(primaryDocPath, `${markdown}\n`, "utf8");
    }
  } else {
    const outputPath = primaryDocPath;
    if (await exists(outputPath)) {
      const content = await readFile(outputPath, "utf8");
      const sanitized = sanitizeGeneratedMarkdown(content);
      if (sanitized !== content) {
        await writeFile(outputPath, sanitized, "utf8");
      }
    }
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

  const message = result.timedOut
    ? `timed out after ${timeoutMs}ms`
    : result.stderr.trim() ||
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

async function hasUsableDocFile(filePath: string, docName: string): Promise<boolean> {
  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      return false;
    }
    const content = sanitizeGeneratedMarkdown(await readFile(filePath, "utf8")).trim();
    if (content.length === 0) {
      return false;
    }
    if (docName === "CLAUDE.md" && !/^#\s*CLAUDE\.md\b/im.test(content)) {
      return false;
    }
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

function formatCommandDisplay(command: string[]): string {
  return command.map((arg, index) => (index === 0 ? arg : formatCommandArg(arg))).join(" ");
}

function formatCommandArg(arg: string): string {
  if (arg.includes("\n")) {
    return `<multiline:${arg.length}chars>`;
  }
  if (arg.length > 140) {
    return `${JSON.stringify(`${arg.slice(0, 137)}...`)}`;
  }
  return arg;
}

function sanitizeGeneratedMarkdown(markdown: string): string {
  const filtered = markdown
    .split("\n")
    .filter((line) => {
      const hasRulePath = /(\.cursor\/rules|\.cursorrules|copilot-instructions\.md)/i.test(line);
      const isAbsenceStatement =
        /\b(no|not found|were found|does not exist|are present|not present)\b/i.test(line);
      return !(hasRulePath && isAbsenceStatement);
    })
    .join("\n");

  return filtered.replace(/\n{3,}/g, "\n\n");
}

function extractClaudeMarkdown(output: string): string {
  const trimmed = output.trim();
  const parsedDirect = tryParseJson(trimmed);
  const directMarkdown = extractMarkdownFromJson(parsedDirect);
  if (directMarkdown) {
    return directMarkdown;
  }

  const parsedLines = trimmed
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") && line.endsWith("}"))
    .map((line) => tryParseJson(line));
  for (let index = parsedLines.length - 1; index >= 0; index -= 1) {
    const markdown = extractMarkdownFromJson(parsedLines[index]);
    if (markdown) {
      return markdown;
    }
  }

  const structuredMatch = trimmed.match(
    /"structured_output"\s*:\s*\{\s*"markdown"\s*:\s*"([\s\S]*?)"\s*\}/
  );
  if (structuredMatch) {
    try {
      return JSON.parse(`"${structuredMatch[1]}"`) as string;
    } catch {
      // fall through
    }
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === "string") {
      return parsed;
    }
  } catch {
    // Fallback to raw output when not valid JSON.
  }
  return trimmed;
}

function tryParseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

function extractMarkdownFromJson(value: unknown): string | undefined {
  if (!value || typeof value !== "object") {
    return undefined;
  }

  if (Array.isArray(value)) {
    for (let index = value.length - 1; index >= 0; index -= 1) {
      const markdown = extractMarkdownFromJson(value[index]);
      if (markdown) {
        return markdown;
      }
    }
    return undefined;
  }

  const record = value as Record<string, unknown>;

  if (typeof record.markdown === "string") {
    return record.markdown;
  }
  if (typeof record.result === "string" && /^#\s*CLAUDE\.md\b/im.test(record.result)) {
    return record.result;
  }

  const structured = record.structured_output;
  if (structured && typeof structured === "object") {
    const markdown = (structured as Record<string, unknown>).markdown;
    if (typeof markdown === "string") {
      return markdown;
    }
  }

  return undefined;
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
