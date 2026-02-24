import type { AgentAdapter, DocMode, GenerationInput } from "./types.js";
import { isCommandAvailable } from "./types.js";

export class CodexAdapter implements AgentAdapter {
  readonly id = "codex" as const;

  async isAvailable(): Promise<boolean> {
    return isCommandAvailable("codex");
  }

  getPrimaryDocFile(docMode: DocMode): string {
    return docMode === "claude" ? "CLAUDE.md" : "AGENTS.md";
  }

  buildPrompt(input: GenerationInput): string {
    if (input.docMode === "native") {
      if (!input.isRepoRoot || !input.isMonorepoRoot) {
        return "/init";
      }
      return `/init

Additional instruction:
This is a monorepo root. In the root AGENTS.md, add a short index of where other AGENTS.md / CLAUDE.md files are located, and do not duplicate detailed package-level content.`;
    }

    const lines = [
      "Analyze this directory and create or update CLAUDE.md as agent onboarding documentation.",
      "Include: project purpose, key commands, coding conventions, testing/lint guidance, and important paths.",
      "Keep it concise and practical."
    ];

    if (input.isRepoRoot && input.isMonorepoRoot) {
      lines.push(
        "This is a monorepo root. Include a short index of where other CLAUDE.md / AGENTS.md files are located.",
        "Do not duplicate detailed package-level content."
      );
      if (input.childDocIndex.length > 0) {
        lines.push("Known subpackage doc locations:");
        for (const docPath of input.childDocIndex) {
          lines.push(`- ${docPath}`);
        }
      }
    }

    return lines.join("\n");
  }

  buildCommand(prompt: string): string[] {
    return ["codex", "exec", prompt];
  }
}
