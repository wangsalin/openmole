import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isSafeMarkdownUrl,
  markdownToPlainText,
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from './markdownPreviewModel';

test('markdown parser renders headings, lists, quotes, and fenced code as blocks', () => {
  const blocks = parseMarkdownBlocks(
    '# Release\n\n- first\n- second\n\n> notice\n\n```json\n{"ok":true}\n```',
  );

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['heading', 'list', 'quote', 'code'],
  );
  assert.equal(blocks[0].type === 'heading' && blocks[0].level, 1);
  assert.equal(blocks[1].type === 'list' && blocks[1].ordered, false);
  assert.equal(blocks[3].type === 'code' && blocks[3].language, 'json');
});

test('markdown inline parser supports bold, code, and http links only', () => {
  const tokens = parseInlineMarkdown(
    'Use **safe** `code` and [docs](https://example.com/path).',
  );
  assert.ok(tokens.some((token) => token.type === 'strong'));
  assert.ok(tokens.some((token) => token.type === 'code'));
  assert.ok(
    tokens.some(
      (token) =>
        token.type === 'link' &&
        token.href === 'https://example.com/path',
    ),
  );

  const unsafe = parseInlineMarkdown(
    '[click](javascript:alert(1)) [data](data:text/html,boom)',
  );
  assert.equal(
    unsafe.some((token) => token.type === 'link'),
    false,
  );
  assert.equal(isSafeMarkdownUrl('javascript:alert(1)'), false);
  assert.equal(isSafeMarkdownUrl('JaVaScRiPt:alert(1)'), false);
  assert.equal(isSafeMarkdownUrl('//example.com'), false);
  assert.equal(isSafeMarkdownUrl('http://example.com'), true);
  assert.equal(isSafeMarkdownUrl('https://example.com'), true);
});

test('markdown blocks support ordered lists and multiline paragraphs', () => {
  const blocks = parseMarkdownBlocks(
    'First line\nsecond line\n\n1. one\n2. two\n\n```\nplain <b>code</b>\n```',
  );

  assert.deepEqual(
    blocks.map((block) => block.type),
    ['paragraph', 'list', 'code'],
  );
  assert.equal(blocks[1].type === 'list' && blocks[1].ordered, true);
  assert.equal(blocks[2].type === 'code' && blocks[2].value, 'plain <b>code</b>');
});

test('markdown preview never converts raw HTML or images into executable markup', () => {
  const tokens = parseInlineMarkdown(
    '<script>alert(1)</script> ![tracker](https://example.com/pixel.png)',
  );
  assert.equal(
    tokens.some((token) => token.type === 'link'),
    false,
  );
  const text = tokens
    .filter((token) => token.type === 'text')
    .map((token) => (token.type === 'text' ? token.value : ''))
    .join('');
  assert.match(text, /<script>alert\(1\)<\/script>/);
  assert.match(text, /tracker/);
  assert.doesNotMatch(text, /pixel\.png/);
});

test('plain-text extraction keeps readable copy without markdown control characters', () => {
  assert.equal(
    markdownToPlainText(
      '# Update\n\n**Important** [details](https://example.com)\n\n- one\n- two',
    ),
    'Update Important details one · two',
  );
});
