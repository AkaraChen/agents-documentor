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
    if (!input.isRepoRoot || !input.isMonorepoRoot) {
      return "/init";
    }

    const indexInstruction = buildMonorepoRootInstruction(input.childDocIndex, "CLAUDE.md / AGENTS.md");
    return `/init\n\n${indexInstruction}`;
  }

  buildCommand(prompt: string): string[] {
    return ["claude", "-p", prompt];
  }
}

function buildMonorepoRootInstruction(paths: string[], docLabel: string): string {
  const lines = [
    "Additional instruction:",
    "This is a monorepo root.",
    `In the root document, add a short index section listing where other ${docLabel} files are located.`,
    "Do not duplicate detailed package-level content from those files."
  ];

  if (paths.length > 0) {
    lines.push("Known subpackage doc locations:");
    for (const docPath of paths) {
      lines.push(`- ${docPath}`);
    }
  }

  return lines.join("\n");
}
