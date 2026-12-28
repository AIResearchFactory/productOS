import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatFileMention,
  encodePeekPath,
  decodePeekPath,
  findMatchingProjectFile,
  extractReferencedFiles,
  replaceFileMentionsWithPeekLinks,
} from '../src/lib/fileMentions.js';

const PROJECT_FILES = [
  'blogs/q3 launch/post.md',
  'blogs/q3.md',
  'blogs/post.md',
  'notes/a.md',
  'notes/a b.md',
  'my post.md',
  'prds/launch-plan.md',
];

test('formatFileMention quotes paths with spaces and leaves plain paths unquoted', () => {
  assert.equal(formatFileMention('blogs/post.md'), '@blogs/post.md');
  assert.equal(formatFileMention('blogs/q3 launch/post.md'), '@"blogs/q3 launch/post.md"');
  assert.equal(formatFileMention('notes/john\'s note.md'), '@"notes/john\'s note.md"');
  assert.equal(formatFileMention('notes/say "hi".md'), '@"notes/say \\"hi\\".md"');
  assert.equal(formatFileMention(''), '@');
});

test('encodePeekPath and decodePeekPath round-trip spaced paths and parentheses', () => {
  const pathWithSpaces = 'blogs/q3 launch/post #1 (final).md';
  const encoded = encodePeekPath(pathWithSpaces);
  assert.equal(encoded, 'blogs/q3%20launch/post%20%231%20%28final%29.md');
  assert.equal(decodePeekPath(encoded), pathWithSpaces);
  assert.equal(decodePeekPath('%E0%A4%A'), '%E0%A4%A');
});

test('findMatchingProjectFile prefers exact match over suffix match', () => {
  assert.equal(findMatchingProjectFile('blogs/q3 launch/post.md', PROJECT_FILES), 'blogs/q3 launch/post.md');
  assert.equal(findMatchingProjectFile('BLOGS/Q3 LAUNCH/POST.MD', PROJECT_FILES), 'blogs/q3 launch/post.md');
  assert.equal(findMatchingProjectFile('my post.md', PROJECT_FILES), 'my post.md');
  assert.equal(findMatchingProjectFile('launch-plan.md', PROJECT_FILES), 'prds/launch-plan.md');
  assert.equal(findMatchingProjectFile('blogs/q3', PROJECT_FILES), null);
});

test('extractReferencedFiles resolves quoted, escaped-space, unquoted-spaced, and plain mentions', () => {
  assert.deepEqual(
    extractReferencedFiles('Summarize @"blogs/q3 launch/post.md" please', PROJECT_FILES),
    ['blogs/q3 launch/post.md']
  );

  assert.deepEqual(
    extractReferencedFiles("Summarize @'blogs/q3 launch/post.md' please", PROJECT_FILES),
    ['blogs/q3 launch/post.md']
  );

  assert.deepEqual(
    extractReferencedFiles('Check @blogs/q3\\ launch/post.md and @my\\ post.md.', PROJECT_FILES),
    ['blogs/q3 launch/post.md', 'my post.md']
  );

  assert.deepEqual(
    extractReferencedFiles('Compare @blogs/q3 launch/post.md? with @blogs/post.md.', PROJECT_FILES),
    ['blogs/q3 launch/post.md', 'blogs/post.md']
  );

  assert.deepEqual(
    extractReferencedFiles('Legacy refs @blogs/post.md and @launch-plan.md', PROJECT_FILES),
    ['blogs/post.md', 'prds/launch-plan.md']
  );
});

test('extractReferencedFiles disambiguates longest match and deduplicates in order', () => {
  assert.deepEqual(
    extractReferencedFiles('Check @blogs/q3 launch/post.md and @blogs/q3.md', PROJECT_FILES),
    ['blogs/q3 launch/post.md', 'blogs/q3.md']
  );

  assert.deepEqual(
    extractReferencedFiles('Check @notes/a b.md vs @notes/a.md', PROJECT_FILES),
    ['notes/a b.md', 'notes/a.md']
  );

  assert.deepEqual(
    extractReferencedFiles(
      'Repeat @blogs/q3 launch/post.md and @"blogs/q3 launch/post.md" and @blogs/q3\\ launch/post.md',
      PROJECT_FILES
    ),
    ['blogs/q3 launch/post.md']
  );
});

test('extractReferencedFiles ignores emails and partial unmatched mentions', () => {
  assert.deepEqual(
    extractReferencedFiles('Email user@example.com or check @blogs/q3', PROJECT_FILES),
    []
  );
});

test('replaceFileMentionsWithPeekLinks encodes peek URLs and preserves whitespace and emails', () => {
  assert.equal(
    replaceFileMentionsWithPeekLinks('See @"blogs/q3 launch/post.md"', PROJECT_FILES),
    'See [@blogs/q3 launch/post.md](peek://blogs/q3%20launch/post.md)'
  );

  assert.equal(
    replaceFileMentionsWithPeekLinks('See @blogs/q3\\ launch/post.md?', PROJECT_FILES),
    'See [@blogs/q3 launch/post.md](peek://blogs/q3%20launch/post.md)?'
  );

  assert.equal(
    replaceFileMentionsWithPeekLinks('See @missing\\ file.md?', PROJECT_FILES),
    'See [@missing file.md](peek://missing%20file.md)?'
  );

  assert.equal(
    replaceFileMentionsWithPeekLinks('Line 1\n@blogs/q3 launch/post.md', PROJECT_FILES),
    'Line 1\n[@blogs/q3 launch/post.md](peek://blogs/q3%20launch/post.md)'
  );

  assert.equal(
    replaceFileMentionsWithPeekLinks('Plain @blogs/post.md and user@example.com', []),
    'Plain [@blogs/post.md](peek://blogs/post.md) and user@example.com'
  );

  // Already-linked mention must not be double-transformed
  const alreadyLinked = 'See [@blogs/post.md](peek://blogs/post.md)';
  assert.equal(replaceFileMentionsWithPeekLinks(alreadyLinked, PROJECT_FILES), alreadyLinked);
});
