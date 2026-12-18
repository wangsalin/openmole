import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';

const root = realpathSync(process.cwd());
const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((path) => /\.md$/i.test(path));
const headingCache = new Map();
const diagnostics = [];

function markdownLines(contents) {
  let fence;
  return contents.split(/\r?\n/).flatMap((line, index) => {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length &&
          !marker[2].trim()) fence = undefined;
      return [];
    }
    if (marker) {
      fence = marker[1];
      return [];
    }
    return [{ line, number: index + 1 }];
  });
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

// Project heading text for anchor comparison; this is not an HTML renderer.
function headingText(source) {
  const segments = [];
  let cursor = 0;
  while (cursor < source.length) {
    const start = source.indexOf('<', cursor);
    const end = start === -1 ? -1 : source.indexOf('>', start + 1);
    if (end === -1) break;
    segments.push(source.slice(cursor, start));
    cursor = end + 1;
  }
  segments.push(source.slice(cursor));
  return segments.join('');
}

function headingAnchors(path) {
  if (!headingCache.has(path)) {
    const result = new Set();
    const original = readFileSync(path, 'utf8');
    for (const { line } of markdownLines(original)) {
      for (const match of line.matchAll(/\b(?:id|name)=["']([^"']+)["']/g)) {
        result.add(match[1]);
      }
      const heading = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      if (!heading) continue;
      const labelText = heading[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      const slug = headingText(labelText)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
        .replace(/\s/g, '-');
      let anchor = slug;
      for (let count = 1; result.has(anchor); count++) anchor = `${slug}-${count}`;
      if (anchor) result.add(anchor);
    }
    headingCache.set(path, result);
  }
  return headingCache.get(path);
}

function insideRepository(path) {
  const fromRoot = relative(root, path);
  return fromRoot !== '..' && !fromRoot.startsWith(`..${sep}`) && !isAbsolute(fromRoot);
}

// Keep the scanner local and dependency-free: a Markdown label is followed
// by a destination, an optional title and the closing link delimiter.
function* inlineTargets(line) {
  const opening = /!?\[[^\]]+\]\(\s*/g;
  for (let match; (match = opening.exec(line));) {
    let cursor = opening.lastIndex;
    let target = '';
    if (line[cursor] === '<') {
      const end = line.indexOf('>', cursor + 1);
      if (end === -1) continue;
      target = line.slice(cursor + 1, end);
      cursor = end + 1;
    } else {
      let depth = 0;
      while (cursor < line.length && !/\s/.test(line[cursor])) {
        const char = line[cursor];
        if (char === '\\' && /[()\\]/.test(line[cursor + 1] ?? '')) {
          target += line[cursor + 1];
          cursor += 2;
          continue;
        }
        if (char === '(') depth++;
        if (char === ')' && depth-- === 0) break;
        target += char;
        cursor++;
      }
      if (depth > 0) continue;
    }
    const close = /^(?:\s+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\((?:\\.|[^()\\])*\)))?\s*\)/.exec(line.slice(cursor));
    if (!close) continue;
    opening.lastIndex = cursor + close[0].length;
    if (target) yield target;
  }
}

for (const file of files) {
  const source = resolve(root, file);
  if (!existsSync(source) || !insideRepository(realpathSync(source))) {
    diagnostics.push(`${file}:1: tracked Markdown file is missing`);
    continue;
  }
  for (const { line, number } of markdownLines(readFileSync(source, 'utf8'))) {
    const definition = /^ {0,3}\[[^\]^][^\]]*\]:\s*(?:<([^>]+)>|(\S+))/.exec(line);
    const targets = definition ? [definition[1] ?? definition[2]] : inlineTargets(line);
    for (const target of targets) {
      if (/^(?:[a-z][a-z\d+.-]*:|\/)/i.test(target)) continue;
      const hash = target.indexOf('#');
      const filePart = hash < 0 ? target : target.slice(0, hash);
      const fragment = hash < 0 ? '' : decode(target.slice(hash + 1));
      const local = decode(filePart.split('?', 1)[0]);
      const destination = local ? resolve(root, dirname(file), local) : resolve(root, file);
      if (!insideRepository(destination) || !existsSync(destination) ||
          !insideRepository(realpathSync(destination))) {
        diagnostics.push(`${file}:${number}: missing local link target ${JSON.stringify(target)}`);
      } else if (fragment && /\.md$/i.test(destination) && statSync(destination).isFile() &&
                 !headingAnchors(destination).has(fragment)) {
        diagnostics.push(`${file}:${number}: missing Markdown anchor ${JSON.stringify(target)}`);
      }
    }
  }
}

if (diagnostics.length) {
  console.error(diagnostics.join('\n'));
  process.exitCode = 1;
} else {
  console.log(`Checked Markdown links in ${files.length} tracked files.`);
}
