import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const checker = fileURLToPath(new URL('./check-doc-links.mjs', import.meta.url));

function fixture(t, content) {
  const cwd = mkdtempSync(join(tmpdir(), 'openmole-docs-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, stdio: 'ignore' });
  git('init', '--quiet');
  mkdirSync(join(cwd, 'docs'));
  writeFileSync(join(cwd, 'README.md'), content);
  writeFileSync(join(cwd, 'docs', 'A # guide.md'), '# Getting Started\n');
  writeFileSync(join(cwd, 'untracked.md'), '[Ignored](missing.md)\n');
  writeFileSync(join(cwd, 'docs', 'Guide(v2).md'), '# Overview\n');
  git('add', 'README.md', 'docs');
  return spawnSync(process.execPath, [checker], { cwd, encoding: 'utf8' });
}

test('checks encoded paths and anchors without fetching URLs or reading fenced links', (t) => {
  const result = fixture(t, [
    '[Guide](docs/A%20%23%20guide.md#getting-started)',
    '[Alt][guide]',
    '[guide]: <docs/A %23 guide.md>',
    '[Offline](https://example.invalid/missing)',
    '````md',
    '```',
    '[Ignored](missing.md)',
    '```',
    '````',
    '~~~md',
    '[Ignored](missing.md)',
    '~~~',
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /3 tracked files/);
});

test('reports a missing path, a missing anchor, and a reference definition with lines', (t) => {
  const result = fixture(t, [
    '[Missing](docs/no.md)',
    '[No heading](docs/A%20%23%20guide.md#missing)',
    '[missing]: missing.md',
  ].join('\n'));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /README\.md:1: missing local link target/);
  assert.match(result.stderr, /README\.md:2: missing Markdown anchor/);
  assert.match(result.stderr, /README\.md:3: missing local link target/);
});

test('checks balanced, escaped and titled inline destinations without prefix errors', (t) => {
  const result = fixture(t, [
    '[Balanced](docs/Guide(v2).md#overview)',
    String.raw`[Escaped](docs/Guide\(v2\).md#overview)`,
    '[Titled](docs/Guide(v2).md#overview "Guide (second edition)") [Missing](docs/Guide(v3).md)',
  ].join('\n'));
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'README.md:3: missing local link target "docs/Guide(v3).md"');
});

test('recognizes slugs from formatted headings and ordinary angle text', (t) => {
  const result = fixture(t, [
    '# Start <em>Here</em> <strong>Today</strong>',
    '# Updates <em>and</em> 3 < 4',
    '[Start](#start-here-today)',
    '[Updates](#updates-and-3--4)',
    '[Wrong](#start-emhereem-today)',
  ].join('\n'));
  assert.equal(result.status, 1);
  assert.equal(result.stderr.trim(), 'README.md:5: missing Markdown anchor "#start-emhereem-today"');
});
