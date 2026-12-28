export interface QualityIssue {
  key: string;
  message: string;
  reason?: string;
  suggestion?: string;
}

export type ArtifactQualityKind = 'prd' | 'roadmap' | 'one_pager' | 'datasheet' | 'positioning' | 'presentation' | 'pr_faq' | 'blog' | 'user_story' | 'competitive' | 'insight';

export function detectArtifactKind(fileNameOrPath: string): ArtifactQualityKind | null;
export function validateArtifactQuality(content: string, kind: ArtifactQualityKind | string | null): QualityIssue[];
