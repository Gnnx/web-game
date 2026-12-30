// Static audit: every named import must exist as an export in the target module.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const dir = 'js';
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const exportsOf = new Map();

for (const f of files) {
  const src = readFileSync(path.join(dir, f), 'utf8');
  const set = new Set();
  const re = /export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z0-9_$]+)/g;
  let m;
  while ((m = re.exec(src))) set.add(m[1]);
  for (const mm of src.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of mm[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop().trim();
      if (name) set.add(name);
    }
  }
  exportsOf.set(f, set);
}

let bad = 0;
for (const f of files) {
  const src = readFileSync(path.join(dir, f), 'utf8');
  for (const mm of src.matchAll(/import\s*\{([^}]*)\}\s*from\s*'\.\/([^']+)'/g)) {
    const target = mm[2];
    if (!exportsOf.has(target)) { console.log(`MISSING MODULE ${f} -> ${target}`); bad++; continue; }
    for (const part of mm[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (!name) continue;
      if (!exportsOf.get(target).has(name)) {
        console.log(`NOT EXPORTED: ${f} imports { ${name} } from ${target}`);
        bad++;
      }
    }
  }
}
console.log(bad ? `${bad} import problem(s)` : 'imports ok: every named import resolves to a real export');
process.exit(bad ? 1 : 0);
