import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';

const markdown = /\.(?:md|markdown)$/i;
const ignoredDirectories = new Set(['.git', 'node_modules']);
const blank = (value) => value.replace(/[^\r\n]/g, ' ');
const normalizeLabel = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();
const isEscaped = (text, index) => {
  let count = 0;
  while (index > 0 && text[--index] === '\\') count++;
  return count % 2 === 1;
};

/** Hide code and comments while preserving source offsets for line numbers. */
function maskCode(source) {
  let fence = null;
  let text = source.split(/(?<=\n)/).map((line) => {
    const opening = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fence) {
      const closing = line.trim();
      if (closing[0] === fence.character && new RegExp(`^${fence.character}{${fence.length},}\\s*$`).test(closing)) fence = null;
      return blank(line);
    }
    if (opening) {
      fence = { character: opening[1][0], length: opening[1].length };
      return blank(line);
    }
    if (/^(?: {4}|\t)/.test(line)) return blank(line);
    return line;
  }).join('');
  text = text.replace(/<!--[\s\S]*?(?:-->|$)/g, blank);
  let masked = '';
  for (let i = 0; i < text.length;) {
    if (text[i] !== '`' || isEscaped(text, i)) {
      masked += text[i++];
      continue;
    }
    let run = 1;
    while (text[i + run] === '`') run++;
    let end = i + run;
    let found = -1;
    while ((end = text.indexOf('`'.repeat(run), end)) !== -1) {
      if (text[end - 1] !== '`' && text[end + run] !== '`') { found = end; break; }
      end += run;
    }
    if (found === -1) { masked += text.slice(i, i + run); i += run; }
    else { masked += blank(text.slice(i, found + run)); i = found + run; }
  }
  return masked;
}

function closeBracket(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (isEscaped(text, i)) continue;
    if (text[i] === '[') depth++;
    if (text[i] === ']' && --depth === 0) return i;
  }
  return -1;
}

function inlineDestination(text, opening) {
  let i = opening + 1;
  while (/\s/.test(text[i] ?? '') && i < text.length) i++;
  let destination = '';
  if (text[i] === '<') {
    const start = ++i;
    while (i < text.length && text[i] !== '\n' && (text[i] !== '>' || isEscaped(text, i))) i++;
    if (text[i] !== '>') return null;
    destination = text.slice(start, i++);
  } else {
    const start = i;
    let depth = 0;
    for (; i < text.length; i++) {
      if (isEscaped(text, i)) continue;
      if (/\s/.test(text[i])) break;
      if (text[i] === '(') depth++;
      if (text[i] === ')') {
        if (depth === 0) break;
        depth--;
      }
    }
    if (depth !== 0) return null;
    destination = text.slice(start, i);
  }
  while (i < text.length && /\s/.test(text[i])) i++;
  // A destination can have an optional quoted or parenthesized title.
  if (['"', "'", '('].includes(text[i])) {
    const delimiter = text[i] === '(' ? ')' : text[i];
    i++;
    while (i < text.length && (text[i] !== delimiter || isEscaped(text, i))) i++;
    if (i === text.length) return null;
    i++;
    while (i < text.length && /\s/.test(text[i])) i++;
  }
  return text[i] === ')' ? { destination, end: i } : null;
}

/** Extract supported Markdown links; output includes destination and source line. */
export function extractLinks(source, inheritedDefinitions = new Map()) {
  let text = maskCode(source);
  const definitions = new Map(inheritedDefinitions);
  const definition = /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^>\n]+)>|(\S+))(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^\n]*\)))?[ \t]*\r?$/gm;
  text = text.replace(definition, (match, label, angle, bare) => {
    const key = normalizeLabel(label);
    if (!definitions.has(key)) definitions.set(key, angle ?? bare);
    return blank(match);
  });
  const links = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '[' || isEscaped(text, i)) continue;
    const close = closeBracket(text, i);
    if (close === -1) continue;
    const label = text.slice(i + 1, close);
    let destination;
    let end = close;
    if (text[close + 1] === '(') {
      const parsed = inlineDestination(text, close + 1);
      if (!parsed) continue;
      destination = parsed.destination;
      end = parsed.end;
    } else if (text[close + 1] === '[') {
      const referenceClose = closeBracket(text, close + 1);
      if (referenceClose === -1) continue;
      const reference = text.slice(close + 2, referenceClose) || label;
      destination = definitions.get(normalizeLabel(reference));
      end = referenceClose;
    } else {
      destination = definitions.get(normalizeLabel(label));
    }
    if (destination !== undefined) {
      const line = source.slice(0, i).split('\n').length;
      links.push({ destination, line });
      // A linked image has a second destination inside the outer link label.
      // Keep reference definitions and source line offsets for that inner link.
      if (label.includes('[')) {
        for (const inner of extractLinks(source.slice(i + 1, close), definitions)) {
          links.push({ ...inner, line: line + inner.line - 1 });
        }
      }
      i = end;
    }
  }
  return links;
}

/** Discover Markdown files without following directory symlinks. */
export async function discoverFiles(input) {
  // Follow an explicitly selected input, but never discover children through
  // symlinks. This also supports working directories mapped through a symlink.
  const info = await stat(input);
  if (info.isFile()) {
    if (!markdown.test(input)) throw new Error(`Input file must end in .md or .markdown: ${input}`);
    return [input];
  }
  if (!info.isDirectory()) throw new Error(`Input must be a file or directory: ${input}`);
  const files = [];
  async function visit(directory) {
    const entries = (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) await visit(full);
      else if (entry.isFile() && markdown.test(entry.name)) files.push(full);
    }
  }
  await visit(input);
  return files;
}

function localTarget(destination, file, root) {
  // Markdown punctuation escapes are separate from URI percent escapes.
  const raw = destination.replace(/\\([!"#$%&'()*+,\-./:;<=>?@[\]\\^_`{|}~])/g, '$1');
  if (!raw || raw.startsWith('#') || raw.startsWith('?') || raw.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(raw)) return null;
  const withoutQuery = raw.split(/[?#]/, 1)[0];
  const decoded = decodeURIComponent(withoutQuery);
  if (decoded.includes('\0')) throw new Error('Path contains a null byte');
  // URLs use / on every platform. Backslashes are accepted as literal filename
  // characters on POSIX and path separators on Windows, matching node:path.
  return decoded.startsWith('/') ? path.resolve(root, `.${decoded}`) : path.resolve(path.dirname(file), decoded);
}

/** Check local file existence only. Does not fetch URLs or validate fragments. */
export async function checkLinks({ input = '.', root } = {}) {
  input = path.resolve(input);
  const inputInfo = await stat(input);
  root = path.resolve(root ?? (inputInfo.isDirectory() ? input : path.dirname(input)));
  if (!(await stat(root)).isDirectory()) throw new Error(`Root must be a directory: ${root}`);
  const files = await discoverFiles(input);
  const broken = [];
  let checked = 0;
  let skipped = 0;
  for (const file of files) {
    const links = extractLinks(await readFile(file, 'utf8'));
    for (const link of links) {
      const record = { file: path.relative(root, file) || path.basename(file), line: link.line, destination: link.destination };
      let target;
      try { target = localTarget(link.destination, file, root); }
      catch (error) {
        checked++;
        broken.push({ ...record, reason: `Invalid path: ${error.message}` });
        continue;
      }
      if (target === null) { skipped++; continue; }
      checked++;
      try { await stat(target); }
      catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        broken.push({ ...record, reason: 'Target does not exist' });
      }
    }
  }
  return { files: files.length, checked, skipped, broken };
}
