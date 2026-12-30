import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';

describe('CLI reference check without docs-site installed', () => {
  let directory: string;
  beforeEach(async () => {
    // The script resolves the generator relative to itself, so a bare copy has none.
    directory = await mkdtemp(join(tmpdir(), 'apx-cli-reference-'));
    await mkdir(join(directory, 'scripts'));
    await copyFile('scripts/cli-reference.mjs', join(directory, 'scripts', 'cli-reference.mjs'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  const check = (required?: string) => {
    // The release test step sets the variable for the whole suite, so never inherit it.
    const env = { ...process.env };
    delete env.APX_REQUIRE_CLI_REFERENCE;
    if (required) env.APX_REQUIRE_CLI_REFERENCE = required;
    return spawnSync(process.execPath, [join(directory, 'scripts', 'cli-reference.mjs'), '--check'], {
      encoding: 'utf8',
      env,
    });
  };

  it('fails when the check is required', () => {
    const result = check('1');

    expect(result.status).to.equal(1);
    expect(result.stderr).to.include('npm --prefix docs-site ci');
  });

  it('skips when the check is not required', () => {
    const result = check();

    expect(result.status).to.equal(0);
    expect(result.stdout).to.include('Skipping CLI reference check');
  });
});
