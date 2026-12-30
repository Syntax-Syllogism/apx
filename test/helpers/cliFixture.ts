import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });

const cliInputs = (): string[] =>
  [
    ...filesUnder(join(repoRoot, 'src')),
    ...filesUnder(join(repoRoot, 'messages')),
    join(repoRoot, 'package.json'),
    join(repoRoot, 'yarn.lock'),
    join(repoRoot, 'bin', 'run.js'),
  ].sort();

// A repository build (`yarn compile`) is usable only if nothing in its inputs is newer than the
// generated manifest; a stale build can be missing commands added to src since it last ran.
const repoBuildIsFresh = (inputs: string[]): boolean => {
  const manifestPath = join(repoRoot, 'oclif.manifest.json');
  if (!existsSync(manifestPath) || !existsSync(join(repoRoot, 'lib'))) return false;
  const manifestMtime = statSync(manifestPath).mtimeMs;
  return inputs.every((path) => statSync(path).mtimeMs <= manifestMtime);
};

/**
 * Returns the repository root when its compiled CLI is up to date, otherwise builds a CLI from
 * source into a cache keyed by the inputs and returns that directory. Nightly maintenance bots run
 * tests on a fresh worktree without compiling first, so tests that spawn the CLI must not depend on
 * a pre-existing `lib/` or `oclif.manifest.json`.
 */
export const buildCli = (): string => {
  const inputs = cliInputs();
  if (repoBuildIsFresh(inputs)) return repoRoot;

  const cache = join(repoRoot, 'node_modules', '.cache');
  mkdirSync(cache, { recursive: true });
  const hash = createHash('sha256');
  const add = (path: string) => {
    hash.update(relative(repoRoot, path));
    hash.update('\0');
    hash.update(readFileSync(path));
  };
  for (const file of inputs) add(file);
  const buildDir = join(cache, `apx-cli-${hash.digest('hex').slice(0, 12)}`);
  if (existsSync(join(buildDir, 'oclif.manifest.json'))) return buildDir;

  const staging = mkdtempSync(join(cache, 'apx-cli-build-'));
  try {
    for (const file of filesUnder(join(repoRoot, 'src')).filter((path) => path.endsWith('.ts'))) {
      const output = join(staging, 'lib', relative(join(repoRoot, 'src'), file)).replace(/\.ts$/, '.js');
      mkdirSync(dirname(output), { recursive: true });
      writeFileSync(
        output,
        ts.transpileModule(readFileSync(file, 'utf8'), {
          fileName: file,
          compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText
      );
    }
    cpSync(join(repoRoot, 'package.json'), join(staging, 'package.json'));
    cpSync(join(repoRoot, 'messages'), join(staging, 'messages'), { recursive: true });
    cpSync(join(repoRoot, 'skills'), join(staging, 'skills'), { recursive: true });
    mkdirSync(join(staging, 'bin'));
    cpSync(join(repoRoot, 'bin', 'run.js'), join(staging, 'bin', 'run.js'));
    const manifest = spawnSync(
      process.execPath,
      [join(repoRoot, 'node_modules', 'oclif', 'bin', 'run.js'), 'manifest'],
      {
        cwd: staging,
        encoding: 'utf8',
      }
    );
    if (manifest.error || manifest.status !== 0) {
      throw new Error(
        `Failed to build the CLI for tests.\n${manifest.error?.stack ?? ''}${manifest.stdout}${manifest.stderr}`
      );
    }
    renameSync(staging, buildDir);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true });
    // Another test process may have finished the same build first.
    if (!existsSync(join(buildDir, 'oclif.manifest.json'))) throw error;
  }
  return buildDir;
};
