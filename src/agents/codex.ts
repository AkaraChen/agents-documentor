import type { AgentAdapter, DocMode, GenerationInput } from "./types.js";
import { isCommandAvailable } from "./types.js";
import { buildClaudeInitPrompt } from "../prompts/claude-init.js";

export class CodexAdapter implements AgentAdapter {
  readonly id = "codex" as const;

  async isAvailable(): Promise<boolean> {
    return isCommandAvailable("codex");
  }

  getPrimaryDocFile(docMode: DocMode): string {
    return docMode === "claude" ? "CLAUDE.md" : "AGENTS.md";
  }

  buildPrompt(input: GenerationInput): string {
    const targetDoc = input.docMode === "claude" ? "CLAUDE.md" : "AGENTS.md";
    return buildClaudeInitPrompt({
      targetDoc,
      isMonorepoRoot: input.isRepoRoot && input.isMonorepoRoot,
      childDocIndex: input.childDocIndex
    });
  }

  buildCommand(prompt: string, options?: { verbose?: boolean; outputFile?: string }): string[] {
    const outputFile = options?.outputFile ?? "AGENTS.md";

    const command = [
      "codex",
      "exec",
      "--sandbox",
      "workspace-write",
      "--skip-git-repo-check",
      "--output-last-message",
      outputFile
    ];

    if (options?.verbose) {
      command.push("--json");
    }

    command.push(prompt);
    return command;
  }
}
