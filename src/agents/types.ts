import { execa } from "execa";

export type AgentId = "claude" | "codex" | "gemini";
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
  buildCommand(prompt: string, options?: { verbose?: boolean; outputFile?: string }): string[];
}

export async function isCommandAvailable(binaryName: string): Promise<boolean> {
  try {
    await execa(binaryName, ["--version"]);
    return true;
  } catch {
    return false;
  }
}
