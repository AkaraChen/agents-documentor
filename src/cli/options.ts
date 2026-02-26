import meow from "meow";
import type { AgentId, DocMode } from "../agents/types.ts";
import type { LanguageId } from "../languages/types.ts";
import type { CliOptions } from "../core/types.ts";

const VALID_AGENTS = new Set<AgentId>(["claude", "codex", "gemini"]);
const VALID_LANGUAGES = new Set<LanguageId>(["js-ts", "rust"]);
const VALID_DOC_MODES = new Set<DocMode>(["native", "claude"]);

export function parseCliOptions(argv: string[]): CliOptions {
  const cli = meow(
    `
Usage
  $ agents-documentor [scan|generate] [options]

Options
  --repo, -C               Repository path (default: cwd)
  --agents, --agent        Comma-separated agents (claude,codex,gemini)
  --languages, --language  Comma-separated languages (js-ts,rust)
  --doc-mode               native|claude
  --dry-run                Print commands only
  --timeout-ms             Timeout per task (default: 300000)
  --concurrency            Parallel tasks for subdirectories (default: 2)
  --link-agents            Auto create AGENTS.md -> CLAUDE.md symlink
  --no-link-agents         Disable symlink creation
  --force-link-agents      Replace conflicting AGENTS.md while linking
  --verbose                More logs
`,
    {
      importMeta: import.meta,
      argv,
      flags: {
        repo: { type: "string", shortFlag: "C", default: process.cwd() },
        agents: { type: "string", default: "claude" },
        languages: { type: "string", default: "js-ts,rust" },
        docMode: { type: "string", default: "claude" },
        dryRun: { type: "boolean", default: false },
        timeoutMs: { type: "number", default: 300000 },
        concurrency: { type: "number", default: 2 },
        linkAgents: { type: "boolean", default: true },
        forceLinkAgents: { type: "boolean", default: false },
        verbose: { type: "boolean", default: false }
      }
    }
  );

  const commandInput = cli.input[0];
  const command = commandInput === "scan" || commandInput === "generate" ? commandInput : "generate";

  const options: CliOptions = {
    command,
    repo: cli.flags.repo,
    agents: splitCsv(cli.flags.agents) as AgentId[],
    languages: splitCsv(cli.flags.languages) as LanguageId[],
    docMode: cli.flags.docMode as DocMode,
    dryRun: cli.flags.dryRun,
    verbose: cli.flags.verbose,
    timeoutMs: cli.flags.timeoutMs,
    concurrency: cli.flags.concurrency,
    linkAgents: cli.flags.linkAgents,
    forceLinkAgents: cli.flags.forceLinkAgents
  };

  validateOptions(options);
  return options;
}

function validateOptions(options: CliOptions): void {
  if (options.agents.length === 0) {
    throw new Error("At least one agent must be provided.");
  }
  if (options.languages.length === 0) {
    throw new Error("At least one language must be provided.");
  }

  for (const agent of options.agents) {
    if (!VALID_AGENTS.has(agent)) {
      throw new Error(`Unsupported agent: ${agent}`);
    }
  }
  for (const language of options.languages) {
    if (!VALID_LANGUAGES.has(language)) {
      throw new Error(`Unsupported language: ${language}`);
    }
  }
  if (!VALID_DOC_MODES.has(options.docMode)) {
    throw new Error(`Invalid doc mode: ${options.docMode}`);
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("timeout-ms must be a positive number.");
  }
  if (!Number.isFinite(options.concurrency) || options.concurrency <= 0) {
    throw new Error("concurrency must be a positive number.");
  }
}

function splitCsv(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}
