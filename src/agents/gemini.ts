import type { AgentAdapter, DocMode, GenerationInput } from "./types.ts";
import { isCommandAvailable } from "./types.ts";
import { buildAgentInitPrompt } from "../prompts/claude-init.ts";

export class GeminiAdapter implements AgentAdapter {
  readonly id = "gemini" as const;

  async isAvailable(): Promise<boolean> {
    return isCommandAvailable("gemini");
  }

  getPrimaryDocFile(docMode: DocMode): string {
    return docMode === "claude" ? "CLAUDE.md" : "AGENTS.md";
  }

  buildPrompt(input: GenerationInput): string {
    const targetDoc = this.getPrimaryDocFile(input.docMode);
    return buildAgentInitPrompt({
      targetDoc,
      isMonorepoRoot: input.isRepoRoot && input.isMonorepoRoot,
      childDocIndex: input.childDocIndex
    });
  }

  buildCommand(prompt: string, options?: { verbose?: boolean; outputFile?: string }): string[] {
    const command = ["gemini", "--approval-mode=yolo"];
    if (options?.verbose) {
      command.push("--output-format=stream-json");
    }
    command.push(prompt);
    return command;
  }
}
