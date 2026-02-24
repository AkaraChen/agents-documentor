import type { AgentAdapter, AgentId, DocMode } from "../agents/types.js";
import type { LanguageId } from "../languages/types.js";

export interface CliOptions {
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

export interface DirectoryTarget {
  dir: string;
  isRepoRoot: boolean;
  languages: Set<LanguageId>;
  reasons: string[];
}

export interface AgentTask {
  adapter: AgentAdapter;
  target: DirectoryTarget;
  isMonorepoRoot: boolean;
  childDocIndex: string[];
}

export interface TaskRunOptions {
  repoRoot: string;
  docMode: DocMode;
  dryRun: boolean;
  timeoutMs: number;
  concurrency: number;
  linkAgents: boolean;
  forceLinkAgents: boolean;
  verbose: boolean;
}

export interface TaskResult {
  ok: boolean;
  dir: string;
  agent: AgentId;
  message: string;
}
