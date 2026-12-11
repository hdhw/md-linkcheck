# md-linkcheck

Catch broken local links before publishing your docs. Scan a Markdown file or an entire repository, get source line numbers for missing files, and use the exit code in CI.

Works offline with **Node.js 22 or newer**. No dependencies, configuration file, or network requests. Scanned files are read only.

## Install

```sh
git clone https://github.com/hdhw/md-linkcheck.git
cd md-linkcheck
npm link
```

Or run it directly, without linking:

```sh
node bin/md-linkcheck.js .
```

## Usage

```sh
md-linkcheck .
md-linkcheck docs/guide.md
md-linkcheck docs --root .
md-linkcheck . --json
md-linkcheck --help
```

For a link to a missing file, the text report looks like:

```text
docs/guide.md:8: ../missing.png (Target does not exist)
3 Markdown file(s), 12 local link(s), 4 skipped, 1 broken.
```

JSON has the same information:

```json
{
  "files": 3,
  "checked": 12,
  "skipped": 4,
  "broken": [
    {
      "file": "docs/guide.md",
      "line": 8,
      "destination": "../missing.png",
      "reason": "Target does not exist"
    }
  ]
}
```

Exit **0** means no broken links, **1** means broken links were found, and **2** means an invalid argument or filesystem error. Reports go to stdout; errors go to stderr. An empty directory succeeds with zero files.

| Option | Behavior |
| --- | --- |
| Input path | One file or directory; defaults to the current directory |
| `--root DIR` | Base for paths beginning with `/`, and for filenames in reports |
| `--json` | Print a JSON report |
| `--help`, `-h` | Print help |
| `--` | Stop option parsing, useful for a path starting with `-` |

The root defaults to the scanned directory, or the parent of a single input file. A nested file's relative links always resolve from that file's directory. Use `--root .` when scanning one page whose `/links` refer to the repository root. Parent paths such as `../other-project/file.md` are allowed; this tool is not a filesystem sandbox.

## Supported Markdown

- Inline links, images (including images wrapped in links), titles, angle-bracket paths with spaces, and balanced or escaped parentheses.
- Full, collapsed, and shortcut reference links. Labels are case insensitive and whitespace is normalized. The first definition wins; unused definitions are not checked.
- `.md` and `.markdown` files, including uppercase extensions, found recursively. `.git`, `node_modules`, and symbolic links are skipped during discovery. An explicitly selected input can be a symlink.
- Percent-encoded paths and Markdown punctuation escapes. Query strings and fragments are removed before checking the target. Directories count as existing targets.
- Fenced code, indented code, inline code spans, and HTML comments are ignored.

External schemes such as `https:`, `mailto:`, and `data:`, protocol-relative URLs, empty destinations, and same-document fragment/query links are skipped. Local link targets may be symlinks, and are checked using normal filesystem resolution.

This is a deliberately small Markdown parser, not a CommonMark renderer. It does not check heading anchors, external URLs, HTML links, MDX, template expressions, multiline reference definitions, HTML entities in paths, or code fences nested inside blockquotes. Indented link lines are treated as code, so deeply nested lists can be skipped. Case sensitivity follows the filesystem. Errors reading a file stop the scan with exit 2 instead of reporting a clean result.

See the [sample guide](examples/guide.md) for a real relative link.

## Use in CI

Add these steps after checking out your repository and installing Node.js:

```yaml
- run: git clone https://github.com/hdhw/md-linkcheck.git /tmp/md-linkcheck
- run: node /tmp/md-linkcheck/bin/md-linkcheck.js .
```

This example uses a Linux runner. Pin the clone to a reviewed commit for reproducible checks. The project's own [workflow](.github/workflows/ci.yml) runs tests and scans this README on Linux and Windows with Node.js 22 and 24.

## Development

```sh
npm test
npm run check
```

The tests create temporary document trees, verify parser behavior, check root resolution and symlink discovery, and exercise CLI exit codes. There is no dependency install step.

MIT licensed; see [LICENSE](LICENSE).
