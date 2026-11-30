import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const oclif = fileURLToPath(new URL('../node_modules/oclif/bin/run.js', import.meta.url));
const directory = mkdtempSync(join(tmpdir(), 'apx-readme-'));
try {
  const generated = join(directory, 'README.md');
  copyFileSync('README.md', generated);
  execFileSync(process.execPath, [oclif, 'readme', '--readme-path', generated], { stdio: 'inherit' });
  if (!readFileSync('README.md').equals(readFileSync(generated))) {
    console.error('README command reference is stale. Run yarn oclif readme.');
    process.exitCode = 1;
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
