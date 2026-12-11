import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkLinks, extractLinks } from '../src/check.js';

const cli = fileURLToPath(new URL('../bin/md-linkcheck.js', import.meta.url));
async function fixture(t, entries) {
  const directory = await mkdtemp(path.join(tmpdir(), 'md-linkcheck-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(entries)) {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
    await writeFile(path.join(directory, name), content);
  }
  return directory;
}

test('extracts inline links, images, nested parentheses, escaped punctuation, and titles', () => {
  const links = extractLinks('[a](file.md) ![image](<two words.png> "image")\n[b](dir/a(b).md) [c](x\\(1\\).md) [d](other.md (title))');
  assert.deepEqual(links.map(({ destination }) => destination), ['file.md', 'two words.png', 'dir/a(b).md', 'x\\(1\\).md', 'other.md']);
  assert.deepEqual(links.map(({ line }) => line), [1, 1, 2, 2, 2]);
});

test('extracts full, collapsed, shortcut references with normalized labels', () => {
  assert.deepEqual(extractLinks('[first][Guide Name]\n[guide name][]\n[guide name]\n[Guide Name]: <docs/guide.md> "Title"\n[Guide Name]: ignored.md').map(({ destination }) => destination), ['docs/guide.md', 'docs/guide.md', 'docs/guide.md']);
});

test('checks images inside links, including reference images and line offsets', async (t) => {
  const directory = await fixture(t, {
    'README.md': '# Linked images\n[![preview](missing.png)](https://example.com)\n[![other][picture]](guide.md)\n[picture]: missing-reference.png',
    'guide.md': '# Guide',
  });
  const report = await checkLinks({ input: directory });
  assert.equal(report.checked, 3);
  assert.equal(report.skipped, 1);
  assert.deepEqual(report.broken.map(({ destination, line }) => ({ destination, line })), [
    { destination: 'missing.png', line: 2 },
    { destination: 'missing-reference.png', line: 3 },
  ]);
});

test('ignores code fences, indented code, inline code, escaped links, and comments', () => {
  const source = '```md\n[bad](one)\n```\n~~~\n[bad](two)\n~~~\n    [bad](three)\n`[bad](four)` and ``[bad](five)``\n\\[bad](six)\n<!-- [bad](seven) -->\n[good](good.md)';
  assert.deepEqual(extractLinks(source), [{ destination: 'good.md', line: 11 }]);
});

test('finds missing files and decodes local paths while skipping URL and fragment links', async (t) => {
  const directory = await fixture(t, {
    'README.md': '[exists](docs/two%20words.md#intro) [abs](/docs/two%20words.md?raw=1) ![broken](missing.png) [query](?a=b) [self](#heading) [ext](https://example.com/a.md) [mail](mailto:a@example.com) [data](data:image/png;base64,AAAA) [cdn](//example.com/a) [empty]()',
    'docs/two words.md': '# Intro\n',
  });
  const report = await checkLinks({ input: directory });
  assert.equal(report.files, 2);
  assert.equal(report.checked, 3);
  assert.equal(report.skipped, 7);
  assert.deepEqual(report.broken, [{ file: 'README.md', line: 1, destination: 'missing.png', reason: 'Target does not exist' }]);
});

test('ignores unused reference definitions, accepts directory links, and reports invalid escapes', async (t) => {
  const directory = await fixture(t, {
    'README.md': '[directory](docs/) [bad](foo%XY.md) [good](file\\(1\\).txt)\n[unused]: nope.md',
    'docs/guide.MARKDOWN': '# Guide',
    'file(1).txt': 'ok',
  });
  const report = await checkLinks({ input: directory });
  assert.equal(report.checked, 3);
  assert.equal(report.files, 2);
  assert.equal(report.broken.length, 1);
  assert.match(report.broken[0].reason, /Invalid path/);
});

test('file input respects an explicit root for absolute links', async (t) => {
  const directory = await fixture(t, { 'docs/guide.md': '[home](/README.md)', 'README.md': '# Home' });
  const report = await checkLinks({ input: path.join(directory, 'docs/guide.md'), root: directory });
  assert.equal(report.checked, 1);
  assert.equal(report.broken.length, 0);
  assert.equal((await checkLinks({ input: path.join(directory, 'docs/guide.md') })).broken.length, 1);
});

test('excludes .git, node_modules and symbolic links during discovery', async (t) => {
  const directory = await fixture(t, { 'README.md': '# Home', '.git/bad.md': '[bad](nope)', 'node_modules/bad.md': '[bad](nope)', 'nested/guide.md': '[ok](../README.md)' });
  try { await symlink(path.join(directory, 'nested'), path.join(directory, 'loop'), process.platform === 'win32' ? 'junction' : 'dir'); }
  catch (error) { if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error; }
  const report = await checkLinks({ input: directory });
  assert.equal(report.files, 2);
  assert.equal(report.checked, 1);
  assert.equal(report.broken.length, 0);
});

test('CLI produces JSON and meaningful exit codes', async (t) => {
  const directory = await fixture(t, { 'good.md': '# Good', 'bad.md': '[missing](nope.md)' });
  let result = spawnSync(process.execPath, [cli, path.join(directory, 'good.md'), '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).broken.length, 0);
  result = spawnSync(process.execPath, [cli, directory, '--json'], { encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).broken[0].destination, 'nope.md');
  result = spawnSync(process.execPath, [cli, '--wat'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unknown option/);
  result = spawnSync(process.execPath, [cli, '--root'], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  result = spawnSync(process.execPath, [cli, path.join(directory, 'absent.md')], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  result = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /Usage:/);
});

test('rejects non-Markdown inputs and a file as --root', async (t) => {
  const directory = await fixture(t, { 'file.txt': '', 'README.md': '' });
  await assert.rejects(checkLinks({ input: path.join(directory, 'file.txt') }), /must end/);
  await assert.rejects(checkLinks({ input: directory, root: path.join(directory, 'README.md') }), /must be a directory/);
});
