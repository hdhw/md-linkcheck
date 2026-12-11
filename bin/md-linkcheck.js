#!/usr/bin/env node
import { checkLinks } from '../src/check.js';

const help = `md-linkcheck — check local Markdown links offline

Usage: md-linkcheck [file-or-directory] [--root directory] [--json]

  file-or-directory  Markdown file or folder to scan (default: .)
  --root directory   Base for /root-relative links and report paths
                     (default: input folder, or input file's parent)
  --json             Print a machine-readable report
  --help, -h         Show this help
  --                 Treat remaining argument as a path

Exit codes: 0 clean, 1 broken links, 2 usage or filesystem error.
External URLs and heading fragments are not validated. No network requests.
`;

try {
  const args = process.argv.slice(2);
  const options = {};
  let positional = false;
  let afterSeparator = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!afterSeparator && (arg === '--help' || arg === '-h')) { process.stdout.write(help); process.exit(0); }
    if (!afterSeparator && arg === '--') { afterSeparator = true; continue; }
    if (!afterSeparator && arg === '--json') { options.json = true; continue; }
    if (!afterSeparator && arg === '--root') {
      if (!args[i + 1] || args[i + 1].startsWith('-')) throw new Error('--root requires a directory');
      options.root = args[++i];
      continue;
    }
    if (!afterSeparator && arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    if (positional) throw new Error('Pass one input file or directory');
    positional = true;
    options.input = arg;
  }
  const report = await checkLinks(options);
  if (options.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const issue of report.broken) console.log(`${issue.file}:${issue.line}: ${issue.destination} (${issue.reason})`);
    console.log(`${report.files} Markdown file(s), ${report.checked} local link(s), ${report.skipped} skipped, ${report.broken.length} broken.`);
  }
  process.exitCode = report.broken.length ? 1 : 0;
} catch (error) {
  console.error(`md-linkcheck: ${error.message}`);
  process.exitCode = 2;
}
