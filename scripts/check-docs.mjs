import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
const root = process.cwd();
const read = p => readFileSync(resolve(root, p), 'utf8');
const errors = [];
// Audit every maintained Markdown file at the repo root and in docs/; never
// allow a newly added guide to silently escape the link/format checks.
const docs = [
  ...readdirSync(root).filter(f => f.endsWith('.md')),
  ...readdirSync(resolve(root, 'docs'))
    .filter(f => f.endsWith('.md'))
    .map(f => 'docs/' + f)
].sort();
for (const file of docs) {
  if (!existsSync(resolve(root, file))) {
    errors.push('Missing ' + file);
    continue;
  }
  const source = read(file);
  // A previous generator mistakenly emitted literal escaped Markdown ticks,
  // breaking inline code and fenced code rendering.
  if (source.includes(String.fromCharCode(92, 96))) {
    errors.push(file + ': escaped Markdown backtick');
  }
  const fence = String.fromCharCode(96, 96, 96);
  const fenceCount = source.split('\n').filter(line => line.trimStart().startsWith(fence)).length;
  if (fenceCount % 2 !== 0) {
    errors.push(file + ': unbalanced fenced code blocks');
  }
  for (const m of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)) {
    const link = m[1].trim().split('#')[0].split('?')[0];
    if (!link || /^(https?:|mailto:|\/\/)/.test(link)) {
      continue;
    }
    if (!existsSync(resolve(root, dirname(file), decodeURIComponent(link)))) {
      errors.push(file + ': broken link ' + link);
    }
  }
}
const methods = {
  'src/engine.ts': [
    'registerHierarchyGuard',
    'addMany',
    'setFormula',
    'addModifier',
    'registerEventHandler',
    'registerOperationDefinition',
    'registerHandler',
    'handlerPlan',
    'beginOperation',
    'sealOperation',
    'submit',
    'reviseOperation',
    'run',
    'decide',
    'retryOperation',
    'exportCharacter',
    'exportSession',
    'exportGame',
    'restoreSession',
    'fromGame',
    'choose',
    'coordinate',
    'attachOperationQueue',
    'registerMergeGroup',
    'addMergeContribution',
    'removeMergeContribution',
    'registerCondition',
    'applyCondition',
    'removeCondition',
    'setConditionActive',
    'advanceConditions'
  ],
  'src/encounter.ts': [
    'addCharacter',
    'join',
    'registerAction',
    'eligible',
    'begin',
    'seal',
    'submit',
    'submitFromCharacter',
    'registerQueueFilter',
    'unregisterQueueFilter',
    'listQueueFilters',
    'run',
    'decide',
    'exportSession',
    'restoreSession'
  ],
  'src/presentation.ts': [
    'view',
    'addElement',
    'moveElement',
    'removeElement',
    'dispatch',
    'exportLayout',
    'dispose'
  ],
  'src/visual.ts': [
    'sync',
    'view',
    'press',
    'reset',
    'snapshot',
    'restore',
    'animated',
    'takeDirty',
    'dispose'
  ],
  'src/library.ts': ['prepare', 'select', 'add'],
  'src/containers.ts': [
    'total',
    'canMove',
    'move',
    'canRemove',
    'violations',
    'rebuild',
    'exportConfiguration',
    'dispose'
  ],
  'src/visual-composition.ts': ['dispatch', 'snapshot', 'restore', 'dispose'],
  'src/visual-dom.ts': ['patch', 'play', 'control', 'dispose'],
  'src/visual-editor.ts': [
    'items',
    'count',
    'get',
    'insert',
    'update',
    'replaceItem',
    'move',
    'rename',
    'remove',
    'replace',
    'undo',
    'redo',
    'subscribe',
    'exportJSON'
  ]
};
const api = existsSync(resolve(root, 'docs/API.md')) ? read('docs/API.md') : '';
for (const [file, names] of Object.entries(methods)) {
  if (!existsSync(resolve(root, file))) {
    errors.push('Missing ' + file);
    continue;
  }
  const source = read(file);
  for (const name of names) {
    if (!new RegExp('\\b' + name + '(?:<[^>]+>)?\\s*\\(').test(source)) {
      errors.push(file + ': missing method ' + name);
    }
    if (!api.includes(name)) {
      errors.push('docs/API.md: undocumented method ' + name);
    }
  }
}
// Current-state entry points must agree with the package version. Historical
// release notes remain versioned snapshots, not current documentation.
const packageVersion = JSON.parse(read('package.json')).version;
const releaseLabel = 'v' + packageVersion.split('.').slice(0, 2).join('.');
for (const filename of ['README.md', 'docs/API.md', 'ROADMAP.md', 'docs/REQUIREMENTS.md']) {
  const document = read(filename);
  if (!document.slice(0, 150).includes(releaseLabel)) {
    errors.push(filename + ': current version ' + releaseLabel + ' missing from title');
  }
}
for (const filename of ['README.md', 'ROADMAP.md', 'DESIGN.md']) {
  if (
    /(?:compile and run 89 automated tests|Status after v0\.6 \(current\)|transactions? presently batch notifications but do not)/i.test(
      read(filename)
    )
  ) {
    errors.push(filename + ': stale implementation claim');
  }
}
if (errors.length) {
  for (const error of errors) {
    console.error('DOCS ERROR:', error);
  }
  process.exitCode = 1;
} else {
  console.log(
    'All maintained Markdown links, formatting, version labels and selected API methods verified (' +
      docs.length +
      ' docs).'
  );
}
