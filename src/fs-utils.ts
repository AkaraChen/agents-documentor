import { readdir } from "node:fs/promises";
import path from "node:path";

export const DEFAULT_IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "target",
  ".next",
  ".turbo",
  ".idea",
  ".vscode",
  "coverage"
]);

export async function walkForFile(
  rootDir: string,
  fileName: string,
  ignoredDirs: Set<string> = DEFAULT_IGNORED_DIRS
): Promise<string[]> {
  const matches: string[] = [];
  const stack: string[] = [rootDir];

  while (stack.length > 0) {
    const currentDir = stack.pop();
    if (!currentDir) {
      continue;
    }

    let entries;
    try {
      entries = await readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (ignoredDirs.has(entry.name)) {
          continue;
        }
        stack.push(fullPath);
        continue;
      }

      if (entry.isFile() && entry.name === fileName) {
        matches.push(fullPath);
      }
    }
  }

  return matches;
}
