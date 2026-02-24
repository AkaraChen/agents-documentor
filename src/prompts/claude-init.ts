export function buildClaudeInitPrompt(params: {
  targetDoc: "CLAUDE.md" | "AGENTS.md";
  isMonorepoRoot: boolean;
  childDocIndex: string[];
}): string {
  const { targetDoc, isMonorepoRoot, childDocIndex } = params;

  const lines = [
    `Please analyze this codebase and create a ${targetDoc} file, which will be given to future instances of Claude Code to operate in this repository.`,
    "",
    "What to add:",
    "",
    "1. Commands that will be commonly used, such as how to build, lint, and run tests. Include the necessary commands to develop in this codebase, such as how to run a single test.",
    "2. High-level code architecture and structure so that future instances can be productive more quickly. Focus on the big-picture architecture that requires reading multiple files to understand.",
    "",
    "Usage notes:",
    "",
    "- If there's already a CLAUDE.md, suggest improvements to it.",
    "- When you make the initial CLAUDE.md, do not repeat yourself and do not include obvious instructions like: Provide helpful error messages to users, Write unit tests for all new utilities, Never include sensitive information (API keys, tokens) in code or commits.",
    "- Avoid listing every component or file structure that can be easily discovered.",
    "- Don't include generic development practices.",
    "- If there are Cursor rules (in .cursor/rules/ or .cursorrules) or Copilot rules (in .github/copilot-instructions.md), include only the important parts if they exist.",
    "- If there is a README.md, include only the important parts if it exists.",
    "- If any of those files do not exist, do not mention their absence.",
    "- Do not make up information such as Common Development Tasks, Tips for Development, Support and Documentation unless this is expressly included in files you read.",
    "",
    `Write the final output as complete markdown for ${targetDoc} only, without code fences or extra explanation.`
  ];

  if (isMonorepoRoot) {
    lines.push(
      "",
      "Additional instruction for monorepo root:",
      `- In root ${targetDoc}, add a short index section listing where other CLAUDE.md / AGENTS.md files are located.`,
      "- Do not duplicate detailed package-level content from child docs."
    );

    if (childDocIndex.length > 0) {
      lines.push("- Known child doc locations:");
      for (const docPath of childDocIndex) {
        lines.push(`  - ${docPath}`);
      }
    }
  }

  return lines.join("\n");
}
