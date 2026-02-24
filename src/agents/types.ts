import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type AgentId = "claude" | "codex";
export type DocMode = "native" | "claude";

export interface GenerationInput {
  dir: string;
  isRepoRoot: boolean;
  isMonorepoRoot: boolean;
  repoRoot: string;
  docMode: DocMode;
  childDocIndex: string[];
}

export interface AgentAdapter {
  readonly id: AgentId;
  isAvailable(): Promise<boolean>;
  getPrimaryDocFile(docMode: DocMode): string;
  buildPrompt(input: GenerationInput): string;
  buildCommand(prompt: string): string[];
}

export async function isCommandAvailable(binaryName: string): Promise<boolean> {
  try {
    await execFileAsync(binaryName, ["--version"]);
    return true;
  } catch {
    return false;
  }
}
