/**
 * Small, dependency-free baseline source hygiene check.
 *
 * Existing modules may still contain long/compact lines. These are reported,
 * rather than auto-rewritten, because large mechanical diffs obscure behavior.
 * Hard failures cover formatting that cannot be justified by runtime needs.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

const roots = ['src', 'web', 'examples', 'test', 'scripts'];
const extensions = new Set(['ts', 'mjs']);
const problems = [];
const oversized = [];
let scanned = 0;

async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await visit(path);
      continue;
    }
    if (!entry.isFile() || !extensions.has(entry.name.split('.').at(-1))) {
      continue;
    }

    const label = relative('.', path).replaceAll('\\', '/');
    const source = await readFile(path, 'utf8');
    scanned++;
    if (!source.endsWith('\n')) {
      problems.push(label + ': missing final newline');
    }

    const lines = source.split('\n');
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index],
        where = label + ':' + (index + 1);
      if (line.endsWith(' ') || line.endsWith('\t')) {
        problems.push(where + ': trailing whitespace');
      }
      if (line.startsWith('\t')) {
        problems.push(where + ': tab indentation');
      }
      if (line.includes('\r')) {
        problems.push(where + ': CRLF line ending');
      }
      if (/^(<<<<<<< |=======\s*$|>>>>>>> )/.test(line)) {
        problems.push(where + ': unresolved merge conflict marker');
      }
      if (line.length > 140) {
        oversized.push({ file: label, line: index + 1, length: line.length });
      }
    }
  }
}

for (const root of roots) {
  await visit(root);
}
console.log('Source hygiene: ' + scanned + ' TypeScript/JavaScript files');
console.log(
  'Long lines (>140 columns): ' +
    oversized.length +
    ' (reported for incremental cleanup; not yet a global failure)'
);
if (oversized.length) {
  const most = [...new Set(oversized.map(x => x.file))];
  console.log('Files with long lines: ' + most.join(', '));
}
if (problems.length) {
  for (const problem of problems) {
    console.error(problem);
  }
  process.exitCode = 1;
} else {
  console.log('No whitespace, line-ending or conflict-marker violations');
}
