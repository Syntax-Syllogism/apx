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
  let expected = readFileSync(generated, 'utf8');
  // oclif wraps long examples with the host shell's continuation character (^ or a backtick on Windows).
  if (process.platform === 'win32') expected = expected.replace(/ [\^`]$/gm, ' \\');
  if (readFileSync('README.md', 'utf8') !== expected) {
    console.error('README command reference is stale. Run yarn oclif readme.');
    process.exitCode = 1;
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
