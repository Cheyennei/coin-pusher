import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const dirs = ['js', 'server', 'tests', 'scripts'];
let failed = 0;
for (const dir of dirs) {
  for (const name of readdirSync(dir)) {
    if (!/\.(m?js)$/.test(name)) continue;
    const file = join(dir, name);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      failed++;
      process.stderr.write(`${file}\n${result.stderr}\n`);
    }
  }
}
if (failed) {
  console.error(`${failed} file(s) failed the syntax check`);
  process.exit(1);
}
console.log('Syntax OK');
