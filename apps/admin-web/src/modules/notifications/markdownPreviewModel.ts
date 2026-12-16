export type MarkdownInlineToken =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: MarkdownInlineToken[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; children: MarkdownInlineToken[] };

export type MarkdownBlock =
  | { type: 'paragraph'; children: MarkdownInlineToken[] }
  | {
      type: 'heading';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      children: MarkdownInlineToken[];
    }
  | {
      type: 'list';
      ordered: boolean;
      items: MarkdownInlineToken[][];
    }
  | { type: 'quote'; children: MarkdownInlineToken[] }
  | { type: 'code'; language?: string; value: string };

export function isSafeMarkdownUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function pushText(tokens: MarkdownInlineToken[], value: string) {
  if (!value) return;
  const previous = tokens[tokens.length - 1];
  if (previous?.type === 'text') {
    previous.value += value;
    return;
  }
  tokens.push({ type: 'text', value });
}

export function parseInlineMarkdown(
  source: string,
  depth = 0,
): MarkdownInlineToken[] {
  const tokens: MarkdownInlineToken[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    const current = source[cursor];

    if (current === '`') {
      const match = source.slice(cursor).match(/^`([^`\n]+)`/);
      if (match) {
        tokens.push({ type: 'code', value: match[1] });
        cursor += match[0].length;
        continue;
      }
    }

    if (current === '!' && source[cursor + 1] === '[') {
      const image = source
        .slice(cursor)
        .match(/^!\[([^\]\n]*)\]\(([^)\s]+)\)/);
      if (image) {
        pushText(tokens, image[1]);
        cursor += image[0].length;
        continue;
      }
    }

    if (current === '[' && depth < 2) {
      const link = source
        .slice(cursor)
        .match(/^\[([^\]\n]+)\]\(([^)\s]+)\)/);
      if (link) {
        if (isSafeMarkdownUrl(link[2])) {
          tokens.push({
            type: 'link',
            href: link[2],
            children: parseInlineMarkdown(link[1], depth + 1),
          });
          cursor += link[0].length;
          continue;
        }
        pushText(tokens, link[0]);
        cursor += link[0].length;
        continue;
      }
    }

    if (source.startsWith('**', cursor)) {
      const end = source.indexOf('**', cursor + 2);
      if (end > cursor + 2) {
        tokens.push({
          type: 'strong',
          children: parseInlineMarkdown(
            source.slice(cursor + 2, end),
            depth + 1,
          ),
        });
        cursor = end + 2;
        continue;
      }
    }

    pushText(tokens, current);
    cursor += 1;
  }
  return tokens;
}

function isBlockStart(line: string): boolean {
  return (
    /^```/.test(line) ||
    /^#{1,6}\s+/.test(line) ||
    /^>\s?/.test(line) ||
    /^[-*+]\s+/.test(line) ||
    /^\d+[.)]\s+/.test(line)
  );
}

export function parseMarkdownBlocks(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let cursor = 0;

  while (cursor < lines.length) {
    const line = lines[cursor];
    if (!line.trim()) {
      cursor += 1;
      continue;
    }

    const fence = line.match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      cursor += 1;
      const codeLines: string[] = [];
      while (cursor < lines.length && !/^```\s*$/.test(lines[cursor])) {
        codeLines.push(lines[cursor]);
        cursor += 1;
      }
      if (cursor < lines.length) cursor += 1;
      blocks.push({
        type: 'code',
        ...(fence[1] ? { language: fence[1] } : {}),
        value: codeLines.join('\n'),
      });
      continue;
    }

    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length as 1 | 2 | 3 | 4 | 5 | 6,
        children: parseInlineMarkdown(heading[2]),
      });
      cursor += 1;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (cursor < lines.length && /^>\s?/.test(lines[cursor])) {
        quoteLines.push(lines[cursor].replace(/^>\s?/, ''));
        cursor += 1;
      }
      blocks.push({
        type: 'quote',
        children: parseInlineMarkdown(quoteLines.join(' ')),
      });
      continue;
    }

    if (/^[-*+]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const ordered = /^\d+[.)]\s+/.test(line);
      const pattern = ordered ? /^\d+[.)]\s+(.*)$/ : /^[-*+]\s+(.*)$/;
      const items: MarkdownInlineToken[][] = [];
      while (cursor < lines.length && pattern.test(lines[cursor])) {
        const match = lines[cursor].match(pattern);
        if (!match) break;
        items.push(parseInlineMarkdown(match[1]));
        cursor += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    const paragraphLines: string[] = [line];
    cursor += 1;
    while (
      cursor < lines.length &&
      lines[cursor].trim() &&
      !isBlockStart(lines[cursor])
    ) {
      paragraphLines.push(lines[cursor]);
      cursor += 1;
    }
    blocks.push({
      type: 'paragraph',
      children: parseInlineMarkdown(paragraphLines.join(' ')),
    });
  }

  return blocks;
}

function inlineToPlainText(tokens: MarkdownInlineToken[]): string {
  return tokens
    .map((token) => {
      if (token.type === 'text' || token.type === 'code') {
        return token.value;
      }
      return inlineToPlainText(token.children);
    })
    .join('');
}

export function markdownToPlainText(source: string): string {
  return parseMarkdownBlocks(source)
    .map((block) => {
      if (block.type === 'code') return block.value;
      if (block.type === 'list') {
        return block.items
          .map((item) => inlineToPlainText(item))
          .join(' · ');
      }
      return inlineToPlainText(block.children);
    })
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}
