import type { ArtifactType } from '@/api/types';

export const ARTIFACT_DIRECTORY_MAP: Record<ArtifactType, string> = {
  roadmap: 'roadmaps',
  product_vision: 'product-visions',
  one_pager: 'one-pagers',
  prd: 'prds',
  initiative: 'initiatives',
  competitive_research: 'competitive-research',
  user_story: 'user-stories',
  insight: 'insights',
  presentation: 'presentations',
  pr_faq: 'pr-faqs',
  blog: 'blogs',
};

export const ALL_ARTIFACT_TYPES: ArtifactType[] = [
  'roadmap',
  'product_vision',
  'one_pager',
  'prd',
  'initiative',
  'competitive_research',
  'user_story',
  'insight',
  'presentation',
  'pr_faq',
  'blog',
];

const ARTIFACT_ROOT_PREFIXES = [
  ...Object.values(ARTIFACT_DIRECTORY_MAP),
  'artifacts',
].map((dir) => `${dir}/`);

export function getArtifactDirectory(type: string): string {
  const norm = type === 'p_r_d' ? 'prd' : type;
  return ARTIFACT_DIRECTORY_MAP[norm as ArtifactType] || 'artifacts';
}

export function normalizeFolderPath(value: string): string {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\/+|\/+$/g, '');
}

export function getArtifactFilePath(artifact: { id: string; path?: string; artifactType: string }): string {
  if (artifact.path && artifact.path.includes('/') && artifact.path.toLowerCase().endsWith('.md')) {
    return artifact.path;
  }
  if (artifact.id && artifact.id.includes('/') && artifact.id.toLowerCase().endsWith('.md')) {
    return artifact.id;
  }
  return `${getArtifactDirectory(artifact.artifactType)}/${artifact.id}.md`;
}

export function isArtifactFilePath(filePath: string): boolean {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  return ARTIFACT_ROOT_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

export function getArtifactTypeFromPath(filePath: string): ArtifactType | null {
  const normalized = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const topDir = normalized.split('/')[0];
  const entry = Object.entries(ARTIFACT_DIRECTORY_MAP).find(([, dir]) => dir === topDir);
  return entry ? (entry[0] as ArtifactType) : null;
}

export function stripArtifactTypePrefix(relPath: string, type: ArtifactType): string {
  const dir = getArtifactDirectory(type);
  const normalized = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (normalized === dir) return '';
  if (normalized.startsWith(`${dir}/`)) {
    return normalized.slice(dir.length + 1);
  }
  return normalized;
}
