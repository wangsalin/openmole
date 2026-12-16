import { useMemo, type ReactNode } from 'react';
import {
  MarkdownBlock,
  MarkdownInlineToken,
  parseMarkdownBlocks,
} from './markdownPreviewModel';
import './notificationsMarkdown.css';

function renderInlineTokens(tokens: MarkdownInlineToken[]): ReactNode[] {
  return tokens.map((token, index) => {
    if (token.type === 'text') {
      return token.value;
    }
    if (token.type === 'code') {
      return <code key={`code-${index}`}>{token.value}</code>;
    }
    if (token.type === 'strong') {
      return (
        <strong key={`strong-${index}`}>
          {renderInlineTokens(token.children)}
        </strong>
      );
    }
    return (
      <a
        key={`link-${index}`}
        href={token.href}
        target="_blank"
        rel="noreferrer noopener"
      >
        {renderInlineTokens(token.children)}
      </a>
    );
  });
}

const headingTags = {
  1: 'h1',
  2: 'h2',
  3: 'h3',
  4: 'h4',
  5: 'h5',
  6: 'h6',
} as const;

function renderBlock(block: MarkdownBlock, index: number): ReactNode {
  if (block.type === 'code') {
    return (
      <pre key={`code-${index}`}>
        <code
          className={
            block.language ? `language-${block.language}` : undefined
          }
        >
          {block.value}
        </code>
      </pre>
    );
  }
  if (block.type === 'heading') {
    const Heading = headingTags[block.level];
    return (
      <Heading key={`heading-${index}`}>
        {renderInlineTokens(block.children)}
      </Heading>
    );
  }
  if (block.type === 'list') {
    const List = block.ordered ? 'ol' : 'ul';
    return (
      <List key={`list-${index}`}>
        {block.items.map((item, itemIndex) => (
          <li key={`item-${itemIndex}`}>{renderInlineTokens(item)}</li>
        ))}
      </List>
    );
  }
  if (block.type === 'quote') {
    return (
      <blockquote key={`quote-${index}`}>
        {renderInlineTokens(block.children)}
      </blockquote>
    );
  }
  return (
    <p key={`paragraph-${index}`}>
      {renderInlineTokens(block.children)}
    </p>
  );
}

export function MarkdownPreview({
  source,
  className,
}: {
  source: string;
  className?: string;
}) {
  const blocks = useMemo(() => parseMarkdownBlocks(source), [source]);
  return (
    <div
      className={`notification-markdown${className ? ` ${className}` : ''}`}
    >
      {blocks.length ? (
        blocks.map(renderBlock)
      ) : (
        <p className="notification-markdown-empty">暂无正文</p>
      )}
    </div>
  );
}
