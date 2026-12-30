import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect } from 'chai';
import { buildCli } from './helpers/cliFixture.js';

describe('built CLI end-to-end (offline)', () => {
  let binRun = '';
  let projectDir = '';

  before(() => {
    binRun = join(buildCli(), 'bin', 'run.js');
  });

  beforeEach(() => {
    projectDir = mkdtempSync(join(tmpdir(), 'apx-cli-e2e-'));
    writeFileSync(
      join(projectDir, 'sfdx-project.json'),
      JSON.stringify({
        packageDirectories: [{ path: 'force-app', default: true }],
        sourceApiVersion: '61.0',
      })
    );
  });

  afterEach(() => {
    rmSync(projectDir, { recursive: true, force: true });
    projectDir = '';
  });

  const runCli = (args: string[]) =>
    spawnSync(process.execPath, [binRun, ...args], {
      cwd: projectDir,
      encoding: 'utf8',
      env: { ...process.env, SF_DISABLE_LOG_FILE: 'true', FORCE_COLOR: '0' },
    });

  const serviceArgs = [
    'apx',
    'generate',
    'service',
    '--service-basename',
    'CliOfflineService',
    '--at4dx',
    '--api-version',
    '61.0',
    '--output-path',
    'generated',
    '--dry-run',
  ];

  it('prints the dry-run summary for an offline service generation', () => {
    const result = runCli(serviceArgs);

    expect(result.status, result.stderr || result.stdout).to.equal(0);
    expect(result.stdout).to.include('Generated 0 files (0 skipped).');
    expect(existsSync(join(projectDir, 'generated'))).to.equal(false);
  });

  it('returns the documented JSON shape for an offline service dry run', () => {
    const result = runCli([...serviceArgs, '--json']);

    expect(result.status, result.stderr || result.stdout).to.equal(0);
    const output = JSON.parse(result.stdout) as {
      status: number;
      result: {
        baseDir: string;
        created: string[];
        skipped: string[];
        wouldCreate: string[];
      };
      warnings: string[];
    };
    expect(output.status).to.equal(0);
    expect(output.warnings).to.deep.equal([]);
    expect(Object.keys(output.result).sort()).to.deep.equal(['baseDir', 'created', 'skipped', 'wouldCreate']);
    expect(output.result.baseDir).to.equal(join(projectDir, 'generated'));
    expect(output.result.created).to.deep.equal([]);
    expect(output.result.skipped).to.deep.equal([]);
    expect(output.result.wouldCreate).to.be.an('array').that.is.not.empty;
    expect(output.result.wouldCreate.every((path) => path.startsWith(join(projectDir, 'generated')))).to.equal(true);
    expect(output.result.wouldCreate.some((path) => path.endsWith('CliOfflineServiceService.cls-meta.xml'))).to.equal(
      true
    );
    expect(existsSync(join(projectDir, 'generated'))).to.equal(false);
  });
});
