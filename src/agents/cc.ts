import type { AgentAdapter, DocMode, GenerationInput } from "./types.js";
import { isCommandAvailable } from "./types.js";
import { buildClaudeInitPrompt } from "../prompts/claude-init.js";

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly id = "claude" as const;

  async isAvailable(): Promise<boolean> {
    return isCommandAvailable("claude");
  }

  getPrimaryDocFile(_docMode: DocMode): string {
    return "CLAUDE.md";
  }

  buildPrompt(input: GenerationInput): string {
    return buildClaudeInitPrompt({
      targetDoc: "CLAUDE.md",
      isMonorepoRoot: input.isRepoRoot && input.isMonorepoRoot,
      childDocIndex: input.childDocIndex
    });
  }

  buildCommand(prompt: string, options?: { verbose?: boolean; outputFile?: string }): string[] {
    return [
      "claude",
      "-p",
      ...(options?.verbose ? [
        "--output-format", "stream-json", "--include-partial-messages", "--verbose"
      ] : []),
      "--permission-mode",
      "bypassPermissions",
      "--allow-dangerously-skip-permissions",
      "--dangerously-skip-permissions",
      prompt
    ];
  }
}
