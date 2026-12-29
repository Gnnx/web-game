// Checks that every element id the JS reaches for actually exists in index.html.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const html = readFileSync('index.html', 'utf8');
const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
const classes = new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)));

let bad = 0;
const files = readdirSync('js').filter((f) => f.endsWith('.js'));
for (const f of files) {
  const src = readFileSync(path.join('js', f), 'utf8');
  for (const m of src.matchAll(/getElementById\(\s*'([^']+)'\s*\)/g)) {
    if (!ids.has(m[1])) { console.log(`MISSING ID: ${f} wants #${m[1]}`); bad++; }
  }
  for (const m of src.matchAll(/\$\(\s*'([^']+)'\s*\)/g)) {
    if (!ids.has(m[1])) { console.log(`MISSING ID: ${f} wants #${m[1]}`); bad++; }
  }
  for (const m of src.matchAll(/querySelector(?:All)?\(\s*'[^']*?\.([a-zA-Z][\w-]*)[^']*'\s*\)/g)) {
    const usedElsewhere = [...html.matchAll(/class="([^"]+)"/g)].some((c) => c[1].split(/\s+/).includes(m[1]));
    const createdInJs = files.some((g) => readFileSync(path.join('js', g), 'utf8').includes(`class="${m[1]}`)
      || new RegExp(`class="[^"]*\\b${m[1]}\\b`).test(readFileSync(path.join('js', g), 'utf8'))
      || new RegExp(`classList\\.(?:add|toggle)\\('${m[1]}'`).test(readFileSync(path.join('js', g), 'utf8')));
    if (!usedElsewhere && !createdInJs) { console.log(`MISSING CLASS: ${f} queries .${m[1]}`); bad++; }
  }
}
// CSS should style every overlay panel class used by the DOM
for (const c of ['overlay', 'show', 'banner', 'card', 'panel', 'toast', 'intermission', 'icon-row']) {
  const css = readFileSync('styles.css', 'utf8');
  if (!css.includes('.' + c)) { console.log(`NO CSS RULE for .${c}`); bad++; }
}
console.log(bad ? `${bad} markup problem(s)` : 'markup ok: DOM ids/classes used by JS exist');
process.exit(bad ? 1 : 0);
