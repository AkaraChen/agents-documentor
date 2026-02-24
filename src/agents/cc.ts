import type { AgentAdapter, DocMode, GenerationInput } from "./types.js";
import { isCommandAvailable } from "./types.js";

export class ClaudeCodeAdapter implements AgentAdapter {
  readonly id = "claude" as const;

  async isAvailable(): Promise<boolean> {
    return isCommandAvailable("claude");
  }

  getPrimaryDocFile(_docMode: DocMode): string {
    return "CLAUDE.md";
  }

  buildPrompt(input: GenerationInput): string {
    if (input.isRepoRoot && input.isMonorepoRoot) {
      const lines = [
        "/init",
        "In the repository root CLAUDE.md, add a short index listing where other CLAUDE.md and AGENTS.md files are located.",
        "Do not duplicate detailed package-level content from child docs."
      ];
      if (input.childDocIndex.length > 0) {
        lines.push("Known child doc locations:");
        for (const docPath of input.childDocIndex) {
          lines.push(`- ${docPath}`);
        }
      }
      return lines.join("\n");
    }
    return "/init";
  }

  buildCommand(prompt: string, options?: { verbose?: boolean; outputFile?: string }): string[] {
    return [
      "claude",
      "--model",
      "sonnet",
      "--no-session-persistence",
      "--dangerously-skip-permissions",
      "--strict-mcp-config",
      "--mcp-config",
      '{"mcpServers":{}}',
      "-p",
      ...(options?.verbose ? ["--verbose"] : []),
      prompt
    ];
  }
}
