export type LanguageId = "js-ts" | "rust";

export type TargetKind = "repo-root" | "package" | "crate";

export interface LanguageTarget {
  language: LanguageId;
  kind: TargetKind;
  dir: string;
  isRepoRoot: boolean;
  reason: string;
}

export interface ScanContext {
  repoRoot: string;
  verbose: boolean;
}

export interface LanguageDetector {
  readonly id: LanguageId;
  detect(ctx: ScanContext): Promise<LanguageTarget[]>;
}
