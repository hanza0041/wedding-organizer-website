import { readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve('.');
const roots = ['server.mjs', 'lib', 'public', 'scripts', 'test'];
const files = [];

function walk(target) {
  const full = join(root, target);
  const st = statSync(full);
  if (st.isFile()) {
    if (/\.(?:mjs|js)$/.test(full)) files.push(full);
    return;
  }
  for (const entry of readdirSync(full)) {
    walk(join(target, entry));
  }
}

for (const item of roots) walk(item);

for (const file of files) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}

console.log(`Syntax check passed for ${files.length} files.`);
execFileSync(process.execPath, ['--test', ...files.filter(f => f.includes(`${join(root, 'test')}`) && f.endsWith('.test.mjs'))], {
  stdio: 'inherit',
});
