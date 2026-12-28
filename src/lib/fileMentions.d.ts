export function formatFileMention(filePath: string): string;

export function encodePeekPath(filePath: string): string;

export function decodePeekPath(rawPath: string): string;

export function findMatchingProjectFile(
  candidate: string,
  projectFiles: string[]
): string | null;

export function extractReferencedFiles(
  text: string,
  projectFiles: string[]
): string[];

export function replaceFileMentionsWithPeekLinks(
  text: string,
  projectFiles?: string[]
): string;
