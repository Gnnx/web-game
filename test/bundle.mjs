// Bundle crawler: verifies a staged folder is self-contained.
// Walks index.html's relative refs, then resolves every ES module import recursively,
// and fails if anything is missing or reaches outside the bundle.
//
//   node test/bundle.mjs [dir]     (default: dist)

import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const dir = resolve(process.argv[2] || 'dist');
const entry = join(dir, 'index.html');
if (!existsSync(entry)) {
  console.log(`bundle FAIL: no index.html in ${dir}`);
  process.exit(1);
}

const seen = new Set();
const problems = [];
const queue = [entry];

const refRe = /(?:src|href)="([^"]+)"/g;

while (queue.length) {
  const file = queue.shift();
  if (seen.has(file)) continue;
  seen.add(file);
  const src = readFileSync(file, 'utf8');

  if (file.endsWith('.html')) {
    let m;
    while ((m = refRe.exec(src))) {
      const ref = m[1];
      if (/^(data:|https?:|mailto:|#)/.test(ref)) {
        if (/^https?:/.test(ref)) problems.push(`${file}: external request ${ref}`);
        continue;
      }
      if (ref.startsWith('/')) problems.push(`${file}: root-absolute path "${ref}" breaks on subpath hosts (e.g. GitHub Pages)`);
      const target = resolve(dirname(file), ref.split('?')[0]);
      if (!existsSync(target)) problems.push(`${file}: missing ${ref}`);
      else if (/\.(js|css)$/.test(target)) queue.push(target);
    }
  }

  if (file.endsWith('.js')) {
    // Strip comments first: prose that mentions a quoted path (docs love backtick-free
    // examples like `from './foo'`) must never be mistaken for a real import.
    const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    for (const m of code.matchAll(/from\s*'([^']+)'|import\('([^']+)'\)/g)) {
      const ref = m[1] || m[2];
      if (!ref.startsWith('.')) { problems.push(`${file}: bare specifier "${ref}" (needs a bundler)`); continue; }
      const target = resolve(dirname(file), ref);
      if (!existsSync(target)) problems.push(`${file}: missing module ${ref}`);
      else queue.push(target);
    }
  }
}

const js = [...seen].filter((f) => f.endsWith('.js')).length;
const escaped = [...seen].filter((f) => !f.startsWith(dir));
if (escaped.length) problems.push(`bundle escapes its folder: ${escaped.join(', ')}`);

if (problems.length) {
  console.log(`bundle FAIL (${problems.length} problem(s)):`);
  for (const p of [...new Set(problems)]) console.log('  - ' + p);
  process.exit(1);
}
console.log(`bundle ok: ${js} modules + ${seen.size - js} other files, fully self-contained, all paths relative`);
console.log('  ' + readdirSync(dir).join(' '));
