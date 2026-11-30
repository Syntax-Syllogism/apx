import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const generator = fileURLToPath(
  new URL('../docs-site/node_modules/@syntax-syllogism/docs-theme/bin/ss-docs-cli-reference.mjs', import.meta.url)
);
const args = process.argv.slice(2);

if (existsSync(generator)) {
  const result = spawnSync(process.execPath, [generator, ...args], { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} else {
  const hint = 'Run npm --prefix docs-site ci to install the CLI reference generator.';
  if (args.includes('--check') && process.env.APX_REQUIRE_CLI_REFERENCE !== '1') {
    console.log(`Skipping CLI reference check. ${hint}`);
  } else {
    console.error(hint);
    process.exitCode = 1;
  }
}
