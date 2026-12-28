/**
 * Helpers for formatting, parsing, resolving, and rendering `@file` mentions
 * in chat, including paths containing spaces (quoted, escaped, or unquoted
 * known project file paths).
 */

const TRAILING_PUNCT_RE = /[.,;:!?)\]}]+$/;
const END_BOUNDARY_RE = /[\s.,;:!?)\]}"']/;
const PLAIN_MENTION_RE = /^([a-zA-Z0-9_\-./]+)/;
const ESCAPED_TOKEN_RE = /^((?:\\[ \t\\]|[^\s])+)/;
const HAS_ESCAPED_SPACE_RE = /\\[ \t]/;

function isMentionPrefixValid(text, atIndex) {
  return atIndex === 0 || !/[A-Za-z0-9_]/.test(text[atIndex - 1]);
}

function parseQuotedMention(text, atIndex) {
  const quote = text[atIndex + 1];
  if (quote !== '"' && quote !== "'") return null;

  let value = '';
  let i = atIndex + 2;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\r' || ch === '\n') {
      return null;
    }
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1];
      if (next === '\\' || next === '"' || next === "'") {
        value += next;
        i += 2;
        continue;
      }
    }
    if (ch === quote) {
      return { value, endIndex: i + 1 };
    }
    value += ch;
    i += 1;
  }
  return null;
}

function unescapeMentionToken(rawToken) {
  return rawToken.replace(/\\([ \t\\])/g, '$1');
}

function escapeMarkdownLinkLabel(label) {
  return String(label).replace(/[\[\]]/g, '\\$&');
}

function buildLookupCandidates(projectFiles) {
  if (!Array.isArray(projectFiles) || projectFiles.length === 0) return [];

  const candidates = [];
  for (const file of projectFiles) {
    if (typeof file !== 'string' || !file) continue;
    candidates.push({ file, matchLower: file.toLowerCase(), isFullPath: true });

    let slashIdx = file.indexOf('/');
    while (slashIdx !== -1 && slashIdx + 1 < file.length) {
      const suffix = file.slice(slashIdx + 1);
      candidates.push({ file, matchLower: suffix.toLowerCase(), isFullPath: false });
      slashIdx = file.indexOf('/', slashIdx + 1);
    }
  }

  candidates.sort((a, b) => {
    if (b.matchLower.length !== a.matchLower.length) {
      return b.matchLower.length - a.matchLower.length;
    }
    if (a.isFullPath !== b.isFullPath) {
      return a.isFullPath ? -1 : 1;
    }
    return 0;
  });

  return candidates;
}

function matchCandidatePrefix(rest, restLower, sortedCandidates) {
  for (const entry of sortedCandidates) {
    if (!restLower.startsWith(entry.matchLower)) continue;
    const endIdx = entry.matchLower.length;
    const afterChar = rest[endIdx];
    if (afterChar === undefined || END_BOUNDARY_RE.test(afterChar)) {
      return {
        file: entry.file,
        matchText: rest.slice(0, endIdx),
        endOffset: endIdx,
      };
    }
  }
  return null;
}

/**
 * Format a project file path as a chat `@` mention.
 * Paths containing whitespace or quotes are wrapped in double quotes.
 */
export function formatFileMention(filePath) {
  if (!filePath) return '@';
  if (/[\s"']/.test(filePath)) {
    const escaped = String(filePath).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `@"${escaped}"`;
  }
  return `@${filePath}`;
}

/**
 * Encode each path segment for use in a `peek://` link URL.
 */
export function encodePeekPath(filePath) {
  return String(filePath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Decode a `peek://` link path, falling back to the raw value if malformed.
 */
export function decodePeekPath(rawPath) {
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

/**
 * Find a matching project file (case-insensitive exact match preferred,
 * otherwise path-segment suffix match).
 */
export function findMatchingProjectFile(candidate, projectFiles) {
  if (!candidate || !Array.isArray(projectFiles) || projectFiles.length === 0) {
    return null;
  }
  const lower = String(candidate).toLowerCase();
  let suffixMatch = null;
  for (const file of projectFiles) {
    if (typeof file !== 'string' || !file) continue;
    const fileLower = file.toLowerCase();
    if (fileLower === lower) return file;
    if (!suffixMatch && fileLower.endsWith('/' + lower)) {
      suffixMatch = file;
    }
  }
  return suffixMatch;
}

/**
 * Extract deduplicated project file paths referenced by `@` mentions in text.
 * Supports quoted (`@"path with spaces.md"`), escaped-space (`@path\ with\ spaces.md`),
 * unquoted known spaced paths (`@blogs/q3 launch/post.md`), and plain paths.
 */
export function extractReferencedFiles(text, projectFiles) {
  if (!text || typeof text !== 'string' || !Array.isArray(projectFiles) || projectFiles.length === 0) {
    return [];
  }

  const sortedCandidates = buildLookupCandidates(projectFiles);
  const matched = [];
  const seen = new Set();

  const record = (file) => {
    if (file && !seen.has(file)) {
      seen.add(file);
      matched.push(file);
    }
  };

  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '@' || !isMentionPrefixValid(text, i)) continue;

    // 1. Quoted mention: @"blogs/q3 launch/post.md" or @'blogs/q3 launch/post.md'
    const quoted = parseQuotedMention(text, i);
    if (quoted) {
      record(findMatchingProjectFile(quoted.value, projectFiles));
      i = quoted.endIndex - 1;
      continue;
    }

    const rest = text.slice(i + 1);
    if (!rest) break;

    // 2. Escaped-space mention: @blogs/q3\ launch/post.md
    const escapedMatch = rest.match(ESCAPED_TOKEN_RE);
    if (escapedMatch && HAS_ESCAPED_SPACE_RE.test(escapedMatch[1])) {
      const rawToken = escapedMatch[1];
      const unescaped = unescapeMentionToken(rawToken);
      let file = findMatchingProjectFile(unescaped, projectFiles);
      if (!file) {
        const stripped = unescaped.replace(TRAILING_PUNCT_RE, '');
        if (stripped && stripped !== unescaped) {
          file = findMatchingProjectFile(stripped, projectFiles);
        }
      }
      record(file);
      i += rawToken.length;
      continue;
    }

    // 3. Unquoted known project file path (longest match first, handles spaces)
    const prefixMatch = matchCandidatePrefix(rest, rest.toLowerCase(), sortedCandidates);
    if (prefixMatch) {
      record(prefixMatch.file);
      i += prefixMatch.endOffset;
      continue;
    }

    // 4. Fallback non-whitespace token (preserves legacy /@(\S+)/g behavior)
    const plainMatch = rest.match(/^(\S+)/);
    if (plainMatch) {
      record(findMatchingProjectFile(plainMatch[1], projectFiles));
      i += plainMatch[1].length;
    }
  }

  return matched;
}

/**
 * Replace `@` file mentions with markdown `peek://` links while preserving
 * surrounding whitespace and avoiding double-transforming existing links.
 */
export function replaceFileMentionsWithPeekLinks(text, projectFiles = []) {
  if (!text || typeof text !== 'string') return '';

  const sortedCandidates = buildLookupCandidates(projectFiles);
  let output = '';
  let i = 0;

  while (i < text.length) {
    if (text[i] === '@' && (i === 0 || /\s/.test(text[i - 1]))) {
      // 1. Quoted mention
      const quoted = parseQuotedMention(text, i);
      if (quoted && quoted.value) {
        const resolved = findMatchingProjectFile(quoted.value, projectFiles);
        const targetPath = resolved || quoted.value;
        output += `[@${escapeMarkdownLinkLabel(quoted.value)}](peek://${encodePeekPath(targetPath)})`;
        i = quoted.endIndex;
        continue;
      }

      const rest = text.slice(i + 1);
      if (rest) {
        // 2. Escaped-space mention
        const escapedMatch = rest.match(ESCAPED_TOKEN_RE);
        if (escapedMatch && HAS_ESCAPED_SPACE_RE.test(escapedMatch[1])) {
          const rawToken = escapedMatch[1];
          const unescaped = unescapeMentionToken(rawToken);
          let displayPath = unescaped;
          let targetPath = findMatchingProjectFile(unescaped, projectFiles);
          let trailing = '';

          if (!targetPath) {
            const stripped = unescaped.replace(TRAILING_PUNCT_RE, '');
            if (stripped && stripped !== unescaped) {
              const strippedTarget = findMatchingProjectFile(stripped, projectFiles);
              if (strippedTarget || projectFiles.length === 0) {
                displayPath = stripped;
                targetPath = strippedTarget || stripped;
                trailing = unescaped.slice(stripped.length);
              }
            }
          }

          const finalTarget = targetPath || unescaped;
          output += `[@${escapeMarkdownLinkLabel(displayPath)}](peek://${encodePeekPath(finalTarget)})${trailing}`;
          i += 1 + rawToken.length;
          continue;
        }

        // 3. Unquoted known project file path (longest match first, handles spaces)
        const prefixMatch = matchCandidatePrefix(rest, rest.toLowerCase(), sortedCandidates);
        if (prefixMatch) {
          output += `[@${escapeMarkdownLinkLabel(prefixMatch.matchText)}](peek://${encodePeekPath(prefixMatch.file)})`;
          i += 1 + prefixMatch.endOffset;
          continue;
        }

        // 4. Fallback plain mention (preserves existing behavior)
        const plainMatch = rest.match(PLAIN_MENTION_RE);
        if (plainMatch) {
          const filePath = plainMatch[1];
          output += `[@${escapeMarkdownLinkLabel(filePath)}](peek://${encodePeekPath(filePath)})`;
          i += 1 + filePath.length;
          continue;
        }
      }
    }

    output += text[i];
    i += 1;
  }

  return output;
}
