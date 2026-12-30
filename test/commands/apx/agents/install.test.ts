import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect } from 'chai';
import {
  AGENTS_MARKER_END,
  AGENTS_MARKER_START,
  APX_SKILL_NAME,
  SKILLS_CLI_PACKAGE,
  SKILLS_CLI_VERSION,
  buildSkillsArgs,
  findManagedBlock,
  installAgentGuidance,
  resolveNpxInvocation,
  resolveSkillSourceDir,
  writeFileAtomic,
  type SpawnLike,
} from '../../../../src/aep/agentInstall.js';
import ApxAgentsInstall from '../../../../src/commands/apx/agents/install.js';
import { buildCli } from '../../../helpers/cliFixture.js';

const repoRoot = fileURLToPath(new URL('../../../../', import.meta.url));

type MockChildBehavior = {
  code?: number | null;
  signal?: NodeJS.Signals | null;
  error?: NodeJS.ErrnoException;
  stdout?: string;
  stderr?: string;
  installToDir?: string;
  installAgentName?: string;
  installSubdir?: string;
  onRun?: (details: RecordedSpawn) => void;
};

type RecordedSpawn = {
  command: string;
  args: string[];
  cwd: string | URL | undefined;
  shell: boolean | string | undefined;
  env: NodeJS.ProcessEnv | undefined;
  stdio: unknown;
};

const writeFakeSkill = (projectDir: string, subdir = '.agents'): string => {
  const skillPath = join(projectDir, subdir, 'skills', APX_SKILL_NAME);
  mkdirSync(skillPath, { recursive: true });
  writeFileSync(join(skillPath, 'SKILL.md'), '---\nname: apx\ndescription: Installed apx skill.\n---\n', 'utf8');
  return skillPath;
};

const skillsInstalledJson = (skillPath: string, agentName = 'Codex'): string =>
  JSON.stringify([
    {
      name: APX_SKILL_NAME,
      status: 'installed',
      path: skillPath,
      scope: 'project',
      agents: [agentName],
      mode: 'copy',
    },
  ]);

const createMockSpawn = (behavior: MockChildBehavior = {}): { spawn: SpawnLike; calls: RecordedSpawn[] } => {
  const calls: RecordedSpawn[] = [];
  const spawn: SpawnLike = (command, args, options) => {
    const record: RecordedSpawn = {
      command,
      args,
      cwd: options.cwd,
      shell: options.shell,
      env: options.env,
      stdio: options.stdio,
    };
    calls.push(record);
    const child = new EventEmitter() as EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();

    queueMicrotask(() => {
      behavior.onRun?.(record);
      if (behavior.error) {
        child.emit('error', behavior.error);
        return;
      }
      let stdout = behavior.stdout;
      if (behavior.installToDir) {
        const installedPath = writeFakeSkill(behavior.installToDir, behavior.installSubdir);
        if (stdout === undefined && args.includes('--json')) {
          stdout = skillsInstalledJson(installedPath, behavior.installAgentName);
        }
      }
      if (stdout) child.stdout.emit('data', Buffer.from(stdout));
      if (behavior.stderr) child.stderr.emit('data', Buffer.from(behavior.stderr));
      child.emit('close', behavior.code ?? 0, behavior.signal ?? null);
    });

    return child as ReturnType<SpawnLike>;
  };
  return { spawn, calls };
};

const countOccurrences = (text: string, needle: string): number => text.split(needle).length - 1;

describe('apx agents install', () => {
  let tempRoot: string;
  let projectDir: string;
  let skillDir: string;

  beforeEach(async () => {
    process.env.SF_DISABLE_LOG_FILE = 'true';
    tempRoot = await mkdtemp(join(tmpdir(), 'apx agents test-'));
    projectDir = join(tempRoot, 'my project');
    skillDir = join(tempRoot, 'pkg root', 'skills', 'apx');
    await mkdir(projectDir, { recursive: true });
    await mkdir(skillDir, { recursive: true });
    await writeFile(join(skillDir, 'SKILL.md'), '---\nname: apx\ndescription: Test apx skill.\n---\n\n# apx\n', 'utf8');
  });

  afterEach(async () => {
    await rm(tempRoot, { recursive: true, force: true });
  });

  it('ships valid SKILL.md frontmatter and includes /skills in package.json', async () => {
    const bundledSkill = resolveSkillSourceDir();
    const skillText = await readFile(join(bundledSkill, 'SKILL.md'), 'utf8');
    expect(skillText).to.match(/^---\nname: apx\ndescription: .+\n---/m);
    const pkg = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8')) as { files: string[] };
    expect(pkg.files).to.include('/skills');
  });

  it('installs skill and creates AGENTS.md in a fresh project with spaces in paths', async () => {
    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    const result = await installAgentGuidance(
      { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    expect(result.projectDir).to.equal(projectDir);
    expect(result.agentsAction).to.equal('created');
    expect(result.skillsInstalled).to.equal(true);
    expect(result.skillsCliVersion).to.equal(SKILLS_CLI_VERSION);
    expect(result.skillName).to.equal(APX_SKILL_NAME);
    expect(result.agent).to.equal('codex');
    expect(result.yes).to.equal(true);

    expect(mock.calls).to.have.lengthOf(1);
    expect(mock.calls[0].command).to.equal('npx');
    expect(mock.calls[0].cwd).to.equal(projectDir);
    expect(mock.calls[0].shell).to.equal(false);
    expect(mock.calls[0].args).to.deep.equal([
      '--yes',
      SKILLS_CLI_PACKAGE,
      'add',
      skillDir,
      '--skill',
      'apx',
      '--project',
      '--copy',
      '--no-lockfile',
      '--no-gitignore',
      '--agent',
      'codex',
      '--yes',
      '--json',
    ]);

    const content = await readFile(join(projectDir, 'AGENTS.md'), 'utf8');
    expect(content).to.include(AGENTS_MARKER_START);
    expect(content).to.include(AGENTS_MARKER_END);
    expect(content).to.include('sf apx generate');
    expect(content).to.include('sf apx dead');
  });

  it('omits --agent, trailing --yes, and --json when not supplied so skills runs interactively', () => {
    const args = buildSkillsArgs({ skillSourceDir: '/tmp/my skill/apx' });
    expect(args).to.not.include('--agent');
    expect(args).to.not.include('--json');
    // Only the leading npx --yes is present, not the trailing skills --yes.
    expect(args.filter((arg) => arg === '--yes')).to.have.lengthOf(1);
    expect(args[0]).to.equal('--yes');
  });

  it('appends to unrelated AGENTS.md instructions without altering them', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Project rules\n\nKeep code clean.\n', 'utf8');

    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    const result = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    expect(result.agentsAction).to.equal('updated');
    const content = await readFile(agentsPath, 'utf8');
    expect(content.startsWith('# Project rules\n\nKeep code clean.\n\n<!-- apx:start -->')).to.equal(true);
    expect(countOccurrences(content, AGENTS_MARKER_START)).to.equal(1);
  });

  it('replaces an old managed block and preserves another tool block', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    const initial = [
      '<!-- other-tool:start -->',
      '## other-tool',
      'Keep this block intact.',
      '<!-- other-tool:end -->',
      '',
      AGENTS_MARKER_START,
      '## apx',
      'Old guidance line.',
      AGENTS_MARKER_END,
      '',
      '## Local notes',
      'Custom footer.',
      '',
    ].join('\n');
    await writeFile(agentsPath, initial, 'utf8');

    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    const result = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    expect(result.agentsAction).to.equal('updated');
    const content = await readFile(agentsPath, 'utf8');
    expect(content).to.include(
      '<!-- other-tool:start -->\n## other-tool\nKeep this block intact.\n<!-- other-tool:end -->'
    );
    expect(content).to.include('## Local notes\nCustom footer.\n');
    expect(content).to.not.include('Old guidance line.');
    expect(countOccurrences(content, AGENTS_MARKER_START)).to.equal(1);
    expect(countOccurrences(content, AGENTS_MARKER_END)).to.equal(1);
  });

  it('preserves CRLF newline style when updating and appending', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# CRLF Project\r\n\r\nExisting line.\r\n', 'utf8');

    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    const content = await readFile(agentsPath, 'utf8');
    expect(content).to.include('\r\n');
    expect(content.replace(/\r\n/g, '')).to.not.include('\n');
  });

  it('preserves a UTF-8 BOM outside the managed block on append, replacement, and rerun', async () => {
    const bom = Buffer.from([0xef, 0xbb, 0xbf]);
    const agentsPath = join(projectDir, 'AGENTS.md');
    const mock = createMockSpawn({ code: 0, installToDir: projectDir });

    // Append to existing BOM-prefixed instructions.
    await writeFile(agentsPath, Buffer.concat([bom, Buffer.from('# Project rules\n\nExisting.\n', 'utf8')]));
    const appended = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    expect(appended.agentsAction).to.equal('updated');
    const appendedBytes = await readFile(agentsPath);
    expect(appendedBytes.subarray(0, 3).equals(bom)).to.equal(true);
    const appendedText = appendedBytes.toString('utf8');
    expect(appendedText.startsWith(`\uFEFF# Project rules\n\nExisting.\n\n${AGENTS_MARKER_START}`)).to.equal(true);
    expect(countOccurrences(appendedText, '\uFEFF')).to.equal(1);

    // Replace when the managed block starts immediately after the BOM (no preceding newline).
    const immediateBlock = `\uFEFF${AGENTS_MARKER_START}\n## apx\nOld line.\n${AGENTS_MARKER_END}\n`;
    const immediateRange = findManagedBlock(immediateBlock);
    expect(immediateRange?.start).to.equal(1);
    await writeFile(agentsPath, Buffer.concat([bom, Buffer.from(immediateBlock.slice(1), 'utf8')]));
    const replaced = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    expect(replaced.agentsAction).to.equal('updated');
    const replacedBytes = await readFile(agentsPath);
    expect(replacedBytes.subarray(0, 3).equals(bom)).to.equal(true);
    const replacedText = replacedBytes.toString('utf8');
    expect(replacedText.startsWith(`\uFEFF${AGENTS_MARKER_START}\n`)).to.equal(true);
    expect(replacedText).to.not.include('Old line.');
    expect(countOccurrences(replacedText, '\uFEFF')).to.equal(1);

    // Rerun is unchanged and keeps the BOM intact.
    const rerun = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    expect(rerun.agentsAction).to.equal('unchanged');
    expect((await readFile(agentsPath)).subarray(0, 3).equals(bom)).to.equal(true);

    // Replace with BOM, header, and CRLF line endings.
    const crlfWithBom = `# Header\r\n${AGENTS_MARKER_START}\r\nOld CRLF.\r\n${AGENTS_MARKER_END}\r\n# Footer\r\n`;
    await writeFile(agentsPath, Buffer.concat([bom, Buffer.from(crlfWithBom, 'utf8')]));
    const replacedCrlf = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    expect(replacedCrlf.agentsAction).to.equal('updated');
    const replacedCrlfBytes = await readFile(agentsPath);
    expect(replacedCrlfBytes.subarray(0, 3).equals(bom)).to.equal(true);
    const replacedCrlfText = replacedCrlfBytes.toString('utf8');
    expect(replacedCrlfText.startsWith('\uFEFF# Header\r\n')).to.equal(true);
    expect(replacedCrlfText).to.include('# Footer\r\n');
    expect(replacedCrlfText).to.not.include('Old CRLF.');
    expect(replacedCrlfText.replace(/\r\n/g, '')).to.not.include('\n');

    // BOM-only file preserves BOM directly before the managed block without leading blank lines.
    await writeFile(agentsPath, bom);
    const bomOnly = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    expect(bomOnly.agentsAction).to.equal('updated');
    const bomOnlyText = (await readFile(agentsPath)).toString('utf8');
    expect(bomOnlyText.startsWith(`\uFEFF${AGENTS_MARKER_START}\n`)).to.equal(true);
  });

  it('is idempotent on repeat runs', async () => {
    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    const first = await installAgentGuidance(
      { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );
    const second = await installAgentGuidance(
      { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    expect(first.agentsAction).to.equal('created');
    expect(second.agentsAction).to.equal('unchanged');
    expect(mock.calls).to.have.lengthOf(2);

    const content = await readFile(join(projectDir, 'AGENTS.md'), 'utf8');
    expect(countOccurrences(content, AGENTS_MARKER_START)).to.equal(1);
    expect(countOccurrences(content, AGENTS_MARKER_END)).to.equal(1);
  });

  it('preserves file mode and symlink targets on POSIX', async function () {
    if (process.platform === 'win32') this.skip();

    const realAgents = join(tempRoot, 'shared-AGENTS.md');
    await writeFile(realAgents, '# Shared\n', 'utf8');
    await chmod(realAgents, 0o640);
    const linkPath = join(projectDir, 'AGENTS.md');
    await symlink(realAgents, linkPath);

    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mock.spawn, platform: 'linux' }
    );

    expect((await lstat(linkPath)).isSymbolicLink()).to.equal(true);
    expect(await realpath(linkPath)).to.equal(realAgents);
    expect((await stat(realAgents)).mode & 0o777).to.equal(0o640);
    expect(await readFile(realAgents, 'utf8')).to.include(AGENTS_MARKER_START);
  });

  it('writes atomic replacements with restrictive mode preserved on POSIX', async function () {
    if (process.platform === 'win32') this.skip();

    const originalUmask = process.umask(0o022);
    try {
      const privatePath = join(projectDir, 'private-AGENTS.md');
      await writeFileAtomic(privatePath, '# Secret\n', 0o600);
      expect((await stat(privatePath)).mode & 0o777).to.equal(0o600);

      const groupPath = join(projectDir, 'group-AGENTS.md');
      await writeFileAtomic(groupPath, '# Team\n', 0o640);
      expect((await stat(groupPath)).mode & 0o777).to.equal(0o640);

      const defaultPath = join(projectDir, 'default-AGENTS.md');
      await writeFileAtomic(defaultPath, '# Default\n');
      expect((await stat(defaultPath)).mode & 0o777).to.equal(0o644);
    } finally {
      process.umask(originalUmask);
    }
  });

  it('rejects broken symlinks before invoking npx', async function () {
    if (process.platform === 'win32') this.skip();

    await symlink(join(tempRoot, 'does-not-exist.md'), join(projectDir, 'AGENTS.md'));
    const mock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: mock.spawn, platform: 'linux' }
      );
      expect.fail('Expected broken symlink error');
    } catch (error) {
      expect((error as Error).message).to.include('broken symlink');
      expect(mock.calls).to.have.lengthOf(0);
    }
  });

  it('rejects invalid agent IDs, malformed/duplicate markers, and invalid UTF-8 before invoking npx', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    const mock = createMockSpawn({ code: 0 });

    const invalidAgents = ['', '   ', '--flag', 'bad agent', 'a&b'];
    await Promise.all(
      invalidAgents.map(async (badAgent) => {
        try {
          await installAgentGuidance(
            { projectDir, agent: badAgent, yes: true, skillSourceDir: skillDir },
            { spawn: mock.spawn, platform: 'linux' }
          );
          expect.fail(`Expected invalid agent error for "${badAgent}"`);
        } catch (error) {
          expect((error as Error).message).to.include('Invalid --agent');
        }
      })
    );

    const badFiles: Array<{ label: string; bytes: Buffer; expected: string }> = [
      { label: 'missing end', bytes: Buffer.from(`${AGENTS_MARKER_START}\norphan\n`), expected: 'Malformed' },
      {
        label: 'reversed',
        bytes: Buffer.from(`${AGENTS_MARKER_END}\n${AGENTS_MARKER_START}\n`),
        expected: 'appears before',
      },
      {
        label: 'duplicate',
        bytes: Buffer.from(
          `${AGENTS_MARKER_START}\n${AGENTS_MARKER_END}\n${AGENTS_MARKER_START}\n${AGENTS_MARKER_END}\n`
        ),
        expected: 'Duplicate',
      },
      {
        label: 'inline marker',
        bytes: Buffer.from(`text ${AGENTS_MARKER_START}\n${AGENTS_MARKER_END}\n`),
        expected: 'own line',
      },
      { label: 'invalid utf8', bytes: Buffer.from([0xff, 0xfe, 0x00]), expected: 'valid UTF-8' },
      {
        label: 'bom with invalid utf8',
        bytes: Buffer.from([0xef, 0xbb, 0xbf, 0xff]),
        expected: 'valid UTF-8',
      },
    ];

    const checkBadFile = async (testCase: { label: string; bytes: Buffer; expected: string }): Promise<void> => {
      await writeFile(agentsPath, testCase.bytes);
      try {
        await installAgentGuidance(
          { projectDir, yes: true, skillSourceDir: skillDir },
          { spawn: mock.spawn, platform: 'linux' }
        );
        expect.fail(`Expected error for ${testCase.label}`);
      } catch (error) {
        expect((error as Error).message).to.include(testCase.expected);
      }
    };
    await badFiles.reduce<Promise<void>>(
      (chain, testCase) => chain.then(() => checkBadFile(testCase)),
      Promise.resolve()
    );

    expect(mock.calls).to.have.lengthOf(0);
  });

  it('reports missing npx with installation guidance without modifying AGENTS.md', async () => {
    const enoent: NodeJS.ErrnoException = Object.assign(new Error('spawn npx ENOENT'), { code: 'ENOENT' });
    const mock = createMockSpawn({ error: enoent });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: mock.spawn, platform: 'linux' }
      );
      expect.fail('Expected missing npx error');
    } catch (error) {
      expect((error as Error).message).to.include('npx was not found on PATH');
      expect((error as Error).message).to.include('Node.js');
    }
    try {
      await stat(join(projectDir, 'AGENTS.md'));
      expect.fail('AGENTS.md should not be created when npx is missing');
    } catch (error) {
      expect((error as NodeJS.ErrnoException).code).to.equal('ENOENT');
    }
  });

  it('resolves Windows npx invocations safely', () => {
    const args = ['--yes', SKILLS_CLI_PACKAGE, 'add', 'C:\\Program Files\\apx\\skills\\apx'];
    const winDir = 'C:\\Program Files\\nodejs';
    const cliJs = join(winDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    const cmdPath = join(winDir, 'npx.cmd');

    const viaCli = resolveNpxInvocation(args, 'win32', { PATH: winDir }, (path) => path === cmdPath || path === cliJs);
    expect(viaCli.command).to.equal(process.execPath);
    expect(viaCli.args).to.deep.equal([cliJs, ...args]);

    const exePath = join(winDir, 'npx.exe');
    const viaExe = resolveNpxInvocation(args, 'win32', { PATH: winDir }, (path) => path === exePath);
    expect(viaExe.command).to.equal(exePath);
    expect(viaExe.args).to.deep.equal(args);

    const viaShim = resolveNpxInvocation(
      args,
      'win32',
      { PATH: winDir, ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      (path) => path === cmdPath
    );
    expect(viaShim.command).to.equal('C:\\Windows\\System32\\cmd.exe');
    expect(viaShim.windowsVerbatimArguments).to.equal(true);

    expect(() =>
      resolveNpxInvocation(
        ['--yes', 'skills@1.12.2', 'add', 'C:\\bad&dir'],
        'win32',
        { PATH: winDir },
        (path) => path === cmdPath
      )
    ).to.throw('Cannot safely pass special characters');

    expect(() => resolveNpxInvocation(args, 'win32', { PATH: 'C:\\empty' }, () => false)).to.throw(
      'npx was not found on PATH'
    );
  });

  it('handles cancellation, child failure, and subsequent retry without duplicates', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    const cancellations = [{ signal: 'SIGINT' as const }, { code: 130 }];
    await Promise.all(
      cancellations.map(async (cancelled) => {
        const mock = createMockSpawn(cancelled);
        try {
          await installAgentGuidance(
            { projectDir, yes: true, skillSourceDir: skillDir },
            { spawn: mock.spawn, platform: 'linux' }
          );
          expect.fail('Expected cancellation error');
        } catch (error) {
          expect((error as Error).message).to.include('cancelled');
          expect((error as Error).message).to.include('AGENTS.md was not modified');
        }
      })
    );

    const failed = createMockSpawn({ code: 1 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: failed.spawn, platform: 'linux' }
      );
      expect.fail('Expected failure error');
    } catch (error) {
      expect((error as Error).message).to.include('exit code 1');
      expect((error as Error).message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    const retry = createMockSpawn({ code: 0, installToDir: projectDir });
    const result = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: retry.spawn, platform: 'linux' }
    );
    expect(result.agentsAction).to.equal('updated');
    const content = await readFile(agentsPath, 'utf8');
    expect(countOccurrences(content, AGENTS_MARKER_START)).to.equal(1);
  });

  it('surfaces structured skills errors on nonzero exit without modifying AGENTS.md', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    const enotdirDetail = `ENOTDIR: not a directory, mkdir '${join(projectDir, '.agents', 'skills', APX_SKILL_NAME)}'`;
    const cases: Array<{ label: string; stdout: string; expected: string }> = [
      {
        label: 'per-skill ENOTDIR failure',
        stdout: JSON.stringify([{ name: APX_SKILL_NAME, status: 'failed', error: enotdirDetail }]),
        expected: enotdirDetail,
      },
      {
        label: 'top-level fatal failure without skill name',
        stdout: JSON.stringify([
          { status: 'failed', error: 'The --json flag requires --yes (or --all) to run non-interactively.' },
        ]),
        expected: 'The --json flag requires --yes (or --all) to run non-interactively.',
      },
      {
        label: 'per-skill skipped reason on nonzero exit',
        stdout: JSON.stringify([
          { name: APX_SKILL_NAME, status: 'skipped', reason: 'Conflicts with a category directory' },
        ]),
        expected: 'Conflicts with a category directory',
      },
    ];

    await cases.reduce<Promise<void>>(
      (chain, testCase) =>
        chain.then(async () => {
          const mock = createMockSpawn({ code: 1, stdout: testCase.stdout });
          try {
            await installAgentGuidance(
              { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
              { spawn: mock.spawn, platform: 'linux' }
            );
            expect.fail(`Expected error for ${testCase.label}`);
          } catch (error) {
            const message = (error as Error).message;
            expect(message).to.include('exit code 1');
            expect(message).to.include(testCase.expected);
            expect(message).to.include('AGENTS.md was not modified');
          }
        }),
      Promise.resolve()
    );
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');
  });

  it('reports completed project skill writes alongside failed target on mixed multi-agent install', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');
    const codexRelPath = join('.agents', 'skills', APX_SKILL_NAME, 'SKILL.md');
    const claudeError = `ENOTDIR: not a directory, mkdir '${join(projectDir, '.claude', 'skills', APX_SKILL_NAME)}'`;

    // Unattended mixed failure: Codex copy succeeds before Claude Code fails with exit code 1.
    const mixedUnattended = createMockSpawn({
      code: 1,
      installToDir: projectDir,
      installSubdir: '.agents',
      stdout: JSON.stringify([{ name: APX_SKILL_NAME, status: 'failed', error: claudeError }]),
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: mixedUnattended.spawn, platform: 'linux' }
      );
      expect.fail('Expected mixed unattended failure error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('exit code 1');
      expect(message).to.include(claudeError);
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // A pre-existing untouched copy from an earlier run is not reported as written by a later failure.
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(join(projectDir, codexRelPath), oldTime, oldTime);
    const repeatFail = createMockSpawn({
      code: 1,
      stdout: JSON.stringify([{ name: APX_SKILL_NAME, status: 'failed', error: claudeError }]),
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: repeatFail.spawn, platform: 'linux' }
      );
      expect.fail('Expected repeat failure error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include(claudeError);
      expect(message).to.not.include('Partially completed');
    }

    // Cancellation after writing one target also reports the completed copy.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    const cancelledAfterCopy = createMockSpawn({
      signal: 'SIGINT',
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: cancelledAfterCopy.spawn, platform: 'linux' }
      );
      expect.fail('Expected cancellation error after partial copy');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('cancelled');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // Exit-0 verification failure after writing one target also reports the completed copy.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    const unverifiedAfterCopy = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      stdout: JSON.stringify([
        {
          name: APX_SKILL_NAME,
          status: 'installed',
          path: join(projectDir, '.claude', 'skills', APX_SKILL_NAME),
          scope: 'project',
          agents: ['Claude Code'],
        },
      ]),
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: unverifiedAfterCopy.spawn, platform: 'linux' }
      );
      expect.fail('Expected verification error after partial copy');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('was not found');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // Interactive nonzero exit after writing one target also reports the completed copy.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    const interactiveMixed = createMockSpawn({
      code: 1,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: interactiveMixed.spawn, platform: 'linux' }
      );
      expect.fail('Expected interactive failure error after partial copy');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('exit code 1');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');
  });

  it('rejects exit-0 mixed installs that skip a destination due to a category conflict in both modes', async () => {
    const fakeHome = join(tempRoot, 'cat-home');
    const fakeXdgConfig = join(tempRoot, 'cat-xdg');
    await mkdir(fakeHome, { recursive: true });
    await mkdir(fakeXdgConfig, { recursive: true });
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      XDG_CONFIG_HOME: fakeXdgConfig,
    };
    delete baseEnv.SKILLS_CONFIG;
    delete baseEnv.SKILLS_NO_CONFIG;

    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');
    const codexRelPath = join('.agents', 'skills', APX_SKILL_NAME, 'SKILL.md');
    const claudeRelPath = join('.claude', 'skills', APX_SKILL_NAME, 'SKILL.md');
    const claudeNestedDir = join(projectDir, '.claude', 'skills', APX_SKILL_NAME, 'nested');
    const createClaudeCategoryConflict = async (): Promise<void> => {
      await rm(join(projectDir, '.claude'), { recursive: true, force: true });
      await mkdir(claudeNestedDir, { recursive: true });
      await writeFile(join(claudeNestedDir, 'SKILL.md'), '---\nname: nested\ndescription: Nested.\n---\n', 'utf8');
    };
    const conflictStderr = '\u001b[31mconflicts with category:\u001b[39m Claude Code (apx/ contains nested)\n';
    const resetAgentsDir = (): Promise<void> => rm(join(projectDir, '.agents'), { recursive: true, force: true });

    // 1. Unattended configured [codex, claude-code] with category conflict in .claude and exit 0.
    await writeFile(
      join(projectDir, 'skills.config.yaml'),
      'agents:\n  default:\n    - codex\n    - claude-code\n',
      'utf8'
    );
    await createClaudeCategoryConflict();
    const unattendedPartial = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      stderr: conflictStderr,
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: unattendedPartial.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected unattended mixed category conflict failure');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include(claudeRelPath);
      expect(message).to.include('Claude Code (apx/ contains nested)');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // 2. Unattended configured [codex, claude-code] where .claude copy is stale and untouched on rerun.
    await resetAgentsDir();
    await rm(join(projectDir, '.claude'), { recursive: true, force: true });
    const staleClaudeDir = writeFakeSkill(projectDir, '.claude');
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(join(staleClaudeDir, 'SKILL.md'), oldTime, oldTime);
    const unattendedStale = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: unattendedStale.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected unattended stale destination failure');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include(claudeRelPath);
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // 3. Interactive configured [codex, claude-code] with category conflict in .claude and exit 0.
    await resetAgentsDir();
    await createClaudeCategoryConflict();
    const interactivePartial = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: interactivePartial.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected interactive mixed category conflict failure');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include(claudeRelPath);
      expect(message).to.include('contains nested skills: nested');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // 4a. Interactive omitted --agent without agents.default ignores an unselected .claude category directory
    // when the installer succeeds without emitting a category-conflict diagnostic.
    await rm(join(projectDir, 'skills.config.yaml'), { force: true });
    await resetAgentsDir();
    const interactiveUnselected = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    const unselectedOk = await installAgentGuidance(
      { projectDir, yes: false, skillSourceDir: skillDir },
      { spawn: interactiveUnselected.spawn, platform: 'linux', env: baseEnv }
    );
    expect(unselectedOk.agentsAction).to.equal('updated');
    expect(interactiveUnselected.calls[0].stdio).to.deep.equal(['inherit', 'inherit', 'pipe']);
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // 4b. Interactive omitted --agent without agents.default rejects a selected destination when the
    // installer reports SKILLS_CATEGORY_DIR_CONFLICT on stderr.
    await writeFile(agentsPath, '# Existing\n', 'utf8');
    await resetAgentsDir();
    const interactiveDiagnostic =
      '\u001b[33m[SKILLS_CATEGORY_DIR_CONFLICT]\u001b[39m Refusing to replace .claude/skills/apx: it is a category directory with nested skills (nested). Installing would delete them.\n';
    const interactiveSelectedConflict = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      stderr: interactiveDiagnostic,
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: interactiveSelectedConflict.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected interactive selected category conflict failure from stderr diagnostic');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('Refusing to replace .claude/skills/apx');
      expect(message).to.include('nested');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // 5. Unattended omitted --agent without agents.default catches category conflict reported on stderr.
    await resetAgentsDir();
    const unattendedOmitted = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      stderr: conflictStderr,
    });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: unattendedOmitted.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected unattended stderr category conflict failure');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('Claude Code (apx/ contains nested)');
      expect(message).to.include(codexRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // 6. Explicit --agent codex ignores an unrelated .claude category conflict.
    await resetAgentsDir();
    const explicitCodex = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    const codexOk = await installAgentGuidance(
      { projectDir, agent: 'codex', yes: false, skillSourceDir: skillDir },
      { spawn: explicitCodex.spawn, platform: 'linux', env: baseEnv }
    );
    expect(codexOk.agentsAction).to.equal('updated');

    // 7. agents.exclude: [claude-code] in interactive mode ignores the excluded .claude category conflict.
    await writeFile(agentsPath, '# Existing\n', 'utf8');
    await resetAgentsDir();
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  exclude:\n    - claude-code\n', 'utf8');
    const excludedClaude = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
    });
    const excludedOk = await installAgentGuidance(
      { projectDir, yes: false, skillSourceDir: skillDir },
      { spawn: excludedClaude.spawn, platform: 'linux', env: baseEnv }
    );
    expect(excludedOk.agentsAction).to.equal('updated');

    // 8. Complete mixed install writing both .agents and .claude succeeds in both modes.
    await writeFile(
      join(projectDir, 'skills.config.yaml'),
      'agents:\n  default:\n    - codex\n    - claude-code\n',
      'utf8'
    );
    await rm(join(projectDir, '.claude'), { recursive: true, force: true });
    await resetAgentsDir();
    await writeFile(agentsPath, '# Existing\n', 'utf8');
    const bothUnattended = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      onRun: () => {
        writeFakeSkill(projectDir, '.claude');
      },
    });
    const bothUnattendedRes = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: bothUnattended.spawn, platform: 'linux', env: baseEnv }
    );
    expect(bothUnattendedRes.agentsAction).to.equal('updated');

    await resetAgentsDir();
    await rm(join(projectDir, '.claude'), { recursive: true, force: true });
    const bothInteractive = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      onRun: () => {
        writeFakeSkill(projectDir, '.claude');
      },
    });
    const bothInteractiveRes = await installAgentGuidance(
      { projectDir, yes: false, skillSourceDir: skillDir },
      { spawn: bothInteractive.spawn, platform: 'linux', env: baseEnv }
    );
    expect(bothInteractiveRes.agentsAction).to.equal('unchanged');
  });

  it('rejects unattended exit zero when the skill was excluded or not actually installed', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    // Simulate a prior install to confirm exclusion is caught on reruns too.
    writeFakeSkill(projectDir);

    const excluded = createMockSpawn({
      code: 0,
      stdout: JSON.stringify([{ name: APX_SKILL_NAME, status: 'skipped', reason: 'Excluded by --exclude' }]),
    });
    try {
      await installAgentGuidance(
        { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
        { spawn: excluded.spawn, platform: 'linux' }
      );
      expect.fail('Expected excluded skill error');
    } catch (error) {
      expect((error as Error).message).to.include('Excluded by --exclude');
      expect((error as Error).message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    const badPayloads: Array<{ label: string; stdout: string; expected: string }> = [
      { label: 'invalid json', stdout: 'not-json', expected: 'unexpected installer output' },
      {
        label: 'global scope',
        stdout: JSON.stringify([
          {
            name: APX_SKILL_NAME,
            status: 'installed',
            path: join(projectDir, '.agents', 'skills', APX_SKILL_NAME),
            scope: 'global',
            agents: ['Codex'],
          },
        ]),
        expected: 'project agent directory',
      },
      {
        label: 'no agents',
        stdout: JSON.stringify([
          {
            name: APX_SKILL_NAME,
            status: 'installed',
            path: join(projectDir, '.agents', 'skills', APX_SKILL_NAME),
            scope: 'project',
            agents: [],
          },
        ]),
        expected: 'project agent directory',
      },
      {
        label: 'missing file on disk',
        stdout: JSON.stringify([
          {
            name: APX_SKILL_NAME,
            status: 'installed',
            path: join(projectDir, '.claude', 'skills', APX_SKILL_NAME),
            scope: 'project',
            agents: ['Claude Code'],
          },
        ]),
        expected: 'was not found',
      },
      {
        label: 'outside project dir',
        stdout: JSON.stringify([
          {
            name: APX_SKILL_NAME,
            status: 'installed',
            path: skillDir,
            scope: 'project',
            agents: ['Codex'],
          },
        ]),
        expected: 'outside the project directory',
      },
    ];

    await badPayloads.reduce<Promise<void>>(
      (chain, testCase) =>
        chain.then(async () => {
          const mock = createMockSpawn({ code: 0, stdout: testCase.stdout });
          try {
            await installAgentGuidance(
              { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
              { spawn: mock.spawn, platform: 'linux' }
            );
            expect.fail(`Expected error for ${testCase.label}`);
          } catch (error) {
            expect((error as Error).message).to.include(testCase.expected);
            expect((error as Error).message).to.include('AGENTS.md was not modified');
          }
        }),
      Promise.resolve()
    );
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');
  });

  it('rejects interactive exit zero when nothing was written and suppresses global find-skills prompt', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    const userStateDir = join(tempRoot, 'user-state');
    await mkdir(join(userStateDir, 'skills'), { recursive: true });
    const realLockPath = join(userStateDir, 'skills', '.skill-lock.json');
    const originalLock = JSON.stringify({
      version: 3,
      skills: {},
      dismissed: {},
      lastSelectedAgents: ['codex'],
    });
    await writeFile(realLockPath, originalLock, 'utf8');

    let seenStateDir: string | undefined;
    let seenLock: Record<string, unknown> | undefined;
    const cancelled = createMockSpawn({
      code: 0,
      onRun: (record) => {
        seenStateDir = record.env?.XDG_STATE_HOME;
        if (seenStateDir) {
          seenLock = JSON.parse(readFileSync(join(seenStateDir, 'skills', '.skill-lock.json'), 'utf8')) as Record<
            string,
            unknown
          >;
        }
      },
    });

    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: cancelled.spawn, platform: 'linux', env: { ...process.env, XDG_STATE_HOME: userStateDir } }
      );
      expect.fail('Expected interactive cancellation error');
    } catch (error) {
      expect((error as Error).message).to.include('was not installed');
      expect((error as Error).message).to.include('AGENTS.md was not modified');
    }

    expect(seenStateDir).to.be.a('string').and.not.equal(userStateDir);
    expect((seenLock?.dismissed as Record<string, unknown>)?.findSkillsPrompt).to.equal(true);
    expect(seenLock?.lastSelectedAgents).to.deep.equal(['codex']);
    expect(await readFile(realLockPath, 'utf8')).to.equal(originalLock);
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // Temporary state directory is removed after spawn completes.
    try {
      await stat(seenStateDir!);
      expect.fail('Expected temporary XDG_STATE_HOME to be cleaned up');
    } catch (error) {
      expect((error as NodeJS.ErrnoException).code).to.equal('ENOENT');
    }

    // Pre-existing skill left untouched on rerun must still fail.
    const existingSkillPath = writeFakeSkill(projectDir);
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(join(existingSkillPath, 'SKILL.md'), oldTime, oldTime);
    const untouchedRerun = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: false, skillSourceDir: skillDir },
        { spawn: untouchedRerun.spawn, platform: 'linux', env: { ...process.env, XDG_STATE_HOME: userStateDir } }
      );
      expect.fail('Expected untouched rerun error');
    } catch (error) {
      expect((error as Error).message).to.include('was not installed');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // Interactive run that actually writes/updates SKILL.md succeeds.
    const updated = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: '.claude' });
    const result = await installAgentGuidance(
      { projectDir, yes: false, skillSourceDir: skillDir },
      { spawn: updated.spawn, platform: 'linux', env: { ...process.env, XDG_STATE_HOME: userStateDir } }
    );
    expect(result.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);
  });

  it('rejects out-of-project skill directory symlinks before spawning in unattended and interactive modes', async function () {
    if (process.platform === 'win32') this.skip();

    const outsideRoot = join(tempRoot, 'outside root');
    await mkdir(outsideRoot, { recursive: true });
    const realOutsideRoot = await realpath(outsideRoot);
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    const cases: Array<{
      label: string;
      setup: () => Promise<{ linkPath: string; expectedTarget: string }>;
      agent?: string;
      modes?: boolean[];
    }> = [
      {
        label: 'symlinked .agents root',
        agent: 'codex',
        setup: async () => {
          const target = join(realOutsideRoot, 'agents-root');
          await mkdir(target, { recursive: true });
          const linkPath = join(projectDir, '.agents');
          await symlink(target, linkPath);
          return { linkPath, expectedTarget: target };
        },
      },
      {
        label: 'symlinked .agents/skills dir',
        agent: 'codex',
        setup: async () => {
          const target = join(realOutsideRoot, 'agents-skills');
          await mkdir(target, { recursive: true });
          await mkdir(join(projectDir, '.agents'), { recursive: true });
          const linkPath = join(projectDir, '.agents', 'skills');
          await symlink(target, linkPath);
          return { linkPath, expectedTarget: target };
        },
      },
      {
        label: 'relative symlink traversing a symlink before ..',
        agent: 'codex',
        setup: async () => {
          const targetParent = join(realOutsideRoot, 'rel-parent');
          const expectedTarget = join(realOutsideRoot, 'escape');
          await mkdir(targetParent, { recursive: true });
          await mkdir(join(projectDir, '.agents'), { recursive: true });
          await symlink(targetParent, join(projectDir, '.agents', 'dir-link'));
          const linkPath = join(projectDir, '.agents', 'skills');
          await symlink('dir-link/../escape', linkPath);
          return { linkPath, expectedTarget };
        },
      },
      {
        label: 'dangling symlinked .agents/skills/apx dir',
        agent: 'codex',
        setup: async () => {
          const target = join(realOutsideRoot, 'missing-apx');
          await mkdir(join(projectDir, '.agents', 'skills'), { recursive: true });
          const linkPath = join(projectDir, '.agents', 'skills', APX_SKILL_NAME);
          await symlink(target, linkPath);
          return { linkPath, expectedTarget: target };
        },
      },
      {
        label: 'symlinked Eve subagent skills dir',
        agent: 'eve',
        modes: [false],
        setup: async () => {
          const target = join(realOutsideRoot, 'eve-subagent-skills');
          await mkdir(target, { recursive: true });
          const subagentDir = join(projectDir, 'agent', 'subagents', 'planner');
          await mkdir(subagentDir, { recursive: true });
          const linkPath = join(subagentDir, 'skills');
          await symlink(target, linkPath);
          return { linkPath, expectedTarget: target };
        },
      },
    ];

    const runCase = async (testCase: (typeof cases)[number]): Promise<void> => {
      await rm(join(projectDir, '.agents'), { recursive: true, force: true });
      await rm(join(projectDir, 'agent'), { recursive: true, force: true });
      const { linkPath, expectedTarget } = await testCase.setup();

      const modes = testCase.modes ?? [true, false];
      await modes.reduce<Promise<void>>(
        (modeChain, yes) =>
          modeChain.then(async () => {
            const mock = createMockSpawn({ code: 0, installToDir: projectDir });
            try {
              await installAgentGuidance(
                { projectDir, agent: testCase.agent, yes, skillSourceDir: skillDir },
                { spawn: mock.spawn, platform: 'linux' }
              );
              expect.fail(`Expected containment error for ${testCase.label} (yes=${String(yes)})`);
            } catch (error) {
              const message = (error as Error).message;
              expect(message).to.include('outside the project directory');
              expect(message).to.include(linkPath);
              expect(message).to.include(expectedTarget);
              expect(message).to.include('AGENTS.md was not modified');
            }
            expect(mock.calls, `${testCase.label} (yes=${String(yes)}) must not spawn npx`).to.have.lengthOf(0);
            expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');
          }),
        Promise.resolve()
      );
    };

    await cases.reduce<Promise<void>>((chain, testCase) => chain.then(() => runCase(testCase)), Promise.resolve());

    // Unattended Eve install targets only the Eve root (no --subagent), so an unused external
    // subagent skills symlink must not block a valid root install.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await rm(join(projectDir, 'agent'), { recursive: true, force: true });
    const unusedSubagentTarget = join(realOutsideRoot, 'unused-eve-subagent-skills');
    await mkdir(unusedSubagentTarget, { recursive: true });
    const unusedSubagentDir = join(projectDir, 'agent', 'subagents', 'unused');
    await mkdir(unusedSubagentDir, { recursive: true });
    await symlink(unusedSubagentTarget, join(unusedSubagentDir, 'skills'));
    const eveRootMock = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: 'agent' });
    const eveRootResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: true, skillSourceDir: skillDir },
      { spawn: eveRootMock.spawn, platform: 'linux' }
    );
    expect(eveRootResult.agentsAction).to.equal('updated');
    expect(eveRootMock.calls).to.have.lengthOf(1);
    await writeFile(agentsPath, '# Existing\n', 'utf8');

    // Symlink loop in a skill directory fails cleanly before spawning.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await rm(join(projectDir, 'agent'), { recursive: true, force: true });
    await mkdir(join(projectDir, '.agents'), { recursive: true });
    await symlink(join(projectDir, '.agents', 'skills'), join(projectDir, '.agents', 'skills'));
    const loopMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
        { spawn: loopMock.spawn, platform: 'linux' }
      );
      expect.fail('Expected symlink loop error');
    } catch (error) {
      expect((error as Error).message).to.include('symlink loop');
      expect(loopMock.calls).to.have.lengthOf(0);
    }

    // Post-spawn interactive defense-in-depth rejects an external symlink created during the run.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    const postSpawnTarget = join(realOutsideRoot, 'post-spawn-skills');
    await mkdir(postSpawnTarget, { recursive: true });
    const postSpawnMock = createMockSpawn({
      code: 0,
      onRun: () => {
        mkdirSync(join(projectDir, '.agents'), { recursive: true });
        symlinkSync(postSpawnTarget, join(projectDir, '.agents', 'skills'));
        const targetSkill = join(postSpawnTarget, APX_SKILL_NAME);
        mkdirSync(targetSkill, { recursive: true });
        writeFileSync(join(targetSkill, 'SKILL.md'), '---\nname: apx\ndescription: External.\n---\n', 'utf8');
      },
    });
    try {
      await installAgentGuidance(
        { projectDir, agent: 'codex', yes: false, skillSourceDir: skillDir },
        { spawn: postSpawnMock.spawn, platform: 'linux' }
      );
      expect.fail('Expected post-spawn interactive containment error');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('outside the project directory');
      expect(message).to.include(postSpawnTarget);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Existing\n');

    // In-project symlinks and unrelated external symlinks (including unselected agent roots) remain allowed.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await rm(join(projectDir, 'agent'), { recursive: true, force: true });
    const inProjectShared = join(projectDir, 'shared-skills');
    await mkdir(inProjectShared, { recursive: true });
    await mkdir(join(projectDir, '.agents'), { recursive: true });
    await symlink(inProjectShared, join(projectDir, '.agents', 'skills'));
    await symlink(realOutsideRoot, join(projectDir, '.claude'));
    await symlink(realOutsideRoot, join(projectDir, '.trae'));
    await symlink(realOutsideRoot, join(projectDir, 'agent'));
    await symlink(realOutsideRoot, join(projectDir, 'docs'));
    await symlink(realOutsideRoot, join(projectDir, 'data'));

    const allowedMock = createMockSpawn({ code: 0, installToDir: projectDir });
    const allowedResult = await installAgentGuidance(
      { projectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
      { spawn: allowedMock.spawn, platform: 'linux' }
    );
    expect(allowedResult.agentsAction).to.equal('updated');
    expect(allowedMock.calls).to.have.lengthOf(1);

    // Without an explicit agent, external agent roots like .claude are still rejected before spawn.
    await rm(join(projectDir, 'data'), { force: true });
    const wildcardMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: wildcardMock.spawn, platform: 'linux' }
      );
      expect.fail('Expected containment error for external .claude without --agent');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('outside the project directory');
      expect(message).to.include(join(projectDir, '.claude'));
      expect(message).to.include(realOutsideRoot);
    }
    expect(wildcardMock.calls).to.have.lengthOf(0);

    // Explicit claude-code install allows an unrelated external .agents symlink.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await rm(join(projectDir, '.claude'), { recursive: true, force: true });
    await symlink(realOutsideRoot, join(projectDir, '.agents'));
    await mkdir(join(projectDir, '.claude', 'skills'), { recursive: true });
    const claudeMock = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: '.claude' });
    const claudeResult = await installAgentGuidance(
      { projectDir, agent: 'claude-code', yes: true, skillSourceDir: skillDir },
      { spawn: claudeMock.spawn, platform: 'linux' }
    );
    expect(claudeResult.agentsAction).to.equal('unchanged');
    expect(claudeMock.calls).to.have.lengthOf(1);
  });

  it('scopes omitted --agent preflight to configured effective destinations', async () => {
    const outsideRoot = join(tempRoot, 'config-outside');
    await mkdir(outsideRoot, { recursive: true });
    const realOutsideRoot = await realpath(outsideRoot);
    const fakeHome = join(tempRoot, 'config-home');
    const fakeXdgConfig = join(tempRoot, 'config-xdg');
    await mkdir(fakeHome, { recursive: true });
    await mkdir(fakeXdgConfig, { recursive: true });
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      XDG_CONFIG_HOME: fakeXdgConfig,
    };
    delete baseEnv.SKILLS_CONFIG;
    delete baseEnv.SKILLS_NO_CONFIG;

    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Configured\n', 'utf8');
    await symlink(realOutsideRoot, join(projectDir, '.claude'));
    await mkdir(join(projectDir, 'agent', 'subagents', 'planner'), { recursive: true });
    await symlink(realOutsideRoot, join(projectDir, 'agent', 'subagents', 'planner', 'skills'));

    // Local skills.config.yaml defaulting to codex allows unrelated external .claude and Eve subagent symlinks.
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  default:\n    - codex\n', 'utf8');
    const codexMock = createMockSpawn({ code: 0, installToDir: projectDir });
    const codexResult = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: codexMock.spawn, platform: 'linux', env: baseEnv }
    );
    expect(codexResult.agentsAction).to.equal('updated');
    expect(codexMock.calls).to.have.lengthOf(1);

    // Selected codex destination (.agents/skills) is still rejected before spawn.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await mkdir(join(projectDir, '.agents'), { recursive: true });
    await symlink(realOutsideRoot, join(projectDir, '.agents', 'skills'));
    const blockedAgentsMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: blockedAgentsMock.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected containment error for selected .agents/skills under configured default codex');
    } catch (error) {
      expect((error as Error).message).to.include('outside the project directory');
      expect((error as Error).message).to.include(join(projectDir, '.agents', 'skills'));
      expect((error as Error).message).to.include(realOutsideRoot);
    }
    expect(blockedAgentsMock.calls).to.have.lengthOf(0);
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });

    // Configured default including claude-code still rejects external .claude before spawn.
    await writeFile(
      join(projectDir, 'skills.config.yaml'),
      'agents:\n  default:\n    - codex\n    - claude-code\n',
      'utf8'
    );
    const bothMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: bothMock.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected containment error for external .claude when configured default includes claude-code');
    } catch (error) {
      expect((error as Error).message).to.include(join(projectDir, '.claude'));
    }
    expect(bothMock.calls).to.have.lengthOf(0);

    // Flow mapping syntax and skills.config.yml alias also scope preflight to .agents.
    await rm(join(projectDir, 'skills.config.yaml'), { force: true });
    await writeFile(join(projectDir, 'skills.config.yml'), 'agents: { default: [codex] }\n', 'utf8');
    const ymlMock = createMockSpawn({ code: 0, installToDir: projectDir });
    const ymlResult = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: ymlMock.spawn, platform: 'linux', env: baseEnv }
    );
    expect(ymlResult.agentsAction).to.equal('unchanged');
    expect(ymlMock.calls).to.have.lengthOf(1);

    // agents.exclude / agents.include without default still exclude unselected roots.
    await rm(join(projectDir, 'skills.config.yml'), { force: true });
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  include:\n    - codex\n', 'utf8');
    const includeMock = createMockSpawn({ code: 0, installToDir: projectDir });
    await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: includeMock.spawn, platform: 'linux', env: baseEnv }
    );
    expect(includeMock.calls).to.have.lengthOf(1);

    // Global config default applies, and SKILLS_NO_CONFIG=1 restores checking all roots.
    await rm(join(projectDir, 'skills.config.yaml'), { force: true });
    await mkdir(join(fakeXdgConfig, 'skills'), { recursive: true });
    await writeFile(join(fakeXdgConfig, 'skills', 'config.yaml'), 'agents:\n  default:\n    - codex\n', 'utf8');
    const globalMock = createMockSpawn({ code: 0, installToDir: projectDir });
    await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: globalMock.spawn, platform: 'linux', env: baseEnv }
    );
    expect(globalMock.calls).to.have.lengthOf(1);

    const noConfigMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: noConfigMock.spawn, platform: 'linux', env: { ...baseEnv, SKILLS_NO_CONFIG: '1' } }
      );
      expect.fail('Expected containment error when SKILLS_NO_CONFIG=1 ignores configured default');
    } catch (error) {
      expect((error as Error).message).to.include(join(projectDir, '.claude'));
    }
    expect(noConfigMock.calls).to.have.lengthOf(0);

    // Malformed local config falls back conservatively to checking all roots.
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  default: *anchor\n', 'utf8');
    const malformedMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: malformedMock.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected conservative containment error on unsupported YAML alias');
    } catch (error) {
      expect((error as Error).message).to.include(join(projectDir, '.claude'));
    }
    expect(malformedMock.calls).to.have.lengthOf(0);

    // A bare agents.include field (no sequence items) is ignored by skills@1.12.2,
    // so preflight must fall back conservatively and still reject an external .agents/skills destination.
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await rm(join(projectDir, '.claude'), { recursive: true, force: true });
    await mkdir(join(projectDir, '.agents'), { recursive: true });
    await symlink(realOutsideRoot, join(projectDir, '.agents', 'skills'));
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  default:\n    - codex\n  include:\n', 'utf8');
    const bareIncludeMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: bareIncludeMock.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected conservative containment error for bare agents.include alongside codex default');
    } catch (error) {
      expect((error as Error).message).to.include('outside the project directory');
      expect((error as Error).message).to.include(join(projectDir, '.agents', 'skills'));
    }
    expect(bareIncludeMock.calls).to.have.lengthOf(0);
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await symlink(realOutsideRoot, join(projectDir, '.claude'));

    // Local config overriding global default to claude-code rejects external .claude before spawn.
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  default:\n    - claude-code\n', 'utf8');
    const overrideMock = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        { spawn: overrideMock.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected containment error when local config overrides global default to claude-code');
    } catch (error) {
      expect((error as Error).message).to.include(join(projectDir, '.claude'));
    }
    expect(overrideMock.calls).to.have.lengthOf(0);
  });

  it('verifies interactive Eve subagent-only installs while rejecting untouched reruns', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Eve Project\n', 'utf8');

    // Fresh interactive install creating agent/subagents/<name>/skills/apx/SKILL.md from scratch succeeds.
    const plannerSubdir = join('agent', 'subagents', 'planner');
    const freshInstall = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: plannerSubdir });
    const freshResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
      { spawn: freshInstall.spawn, platform: 'linux' }
    );
    expect(freshResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // Pre-existing Eve subagent skill left untouched (cancellation/exclusion) must fail.
    await writeFile(agentsPath, '# Eve Project\n', 'utf8');
    const oldTime = new Date(Date.now() - 10_000);
    utimesSync(join(projectDir, plannerSubdir, 'skills', APX_SKILL_NAME, 'SKILL.md'), oldTime, oldTime);
    const untouched = createMockSpawn({ code: 0 });
    try {
      await installAgentGuidance(
        { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
        { spawn: untouched.spawn, platform: 'linux' }
      );
      expect.fail('Expected untouched Eve subagent rerun error');
    } catch (error) {
      expect((error as Error).message).to.include('was not installed');
      expect((error as Error).message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Eve Project\n');

    // Interactive install adding another nested Eve subagent succeeds.
    const reviewerSubdir = join('agent', 'subagents', 'reviewer');
    const added = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: reviewerSubdir });
    const addedResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
      { spawn: added.spawn, platform: 'linux' }
    );
    expect(addedResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // Interactive rerun updating an existing Eve subagent skill also succeeds.
    const updated = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: plannerSubdir });
    const rerun = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
      { spawn: updated.spawn, platform: 'linux' }
    );
    expect(rerun.agentsAction).to.equal('unchanged');
  });

  it('allows Eve root-only and subagent-only installs when an unselected Eve destination has a category directory', async () => {
    const fakeHome = join(tempRoot, 'eve-cat-home');
    const fakeXdgConfig = join(tempRoot, 'eve-cat-xdg');
    await mkdir(fakeHome, { recursive: true });
    await mkdir(fakeXdgConfig, { recursive: true });
    const baseEnv: NodeJS.ProcessEnv = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      XDG_CONFIG_HOME: fakeXdgConfig,
    };
    delete baseEnv.SKILLS_CONFIG;
    delete baseEnv.SKILLS_NO_CONFIG;

    const agentsPath = join(projectDir, 'AGENTS.md');
    const eveRootRelPath = join('agent', 'skills', APX_SKILL_NAME, 'SKILL.md');
    const plannerNestedDir = join(projectDir, 'agent', 'subagents', 'planner', 'skills', APX_SKILL_NAME, 'nested');
    await mkdir(plannerNestedDir, { recursive: true });
    await writeFile(join(plannerNestedDir, 'SKILL.md'), '---\nname: nested\ndescription: Nested.\n---\n', 'utf8');

    // 1. Unattended Eve root install succeeds despite unselected subagent category directory.
    await writeFile(agentsPath, '# Eve Root\n', 'utf8');
    const unattendedRoot = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: 'agent' });
    const unattendedRootResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: true, skillSourceDir: skillDir },
      { spawn: unattendedRoot.spawn, platform: 'linux', env: baseEnv }
    );
    expect(unattendedRootResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // 2. Interactive Eve root install succeeds when the subagent with a category directory is unselected.
    await rm(join(projectDir, 'agent', 'skills'), { recursive: true, force: true });
    await writeFile(agentsPath, '# Eve Root\n', 'utf8');
    const interactiveRoot = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: 'agent' });
    const interactiveRootResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
      { spawn: interactiveRoot.spawn, platform: 'linux', env: baseEnv }
    );
    expect(interactiveRootResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // 3. Interactive Eve root install still rejects when the installer reports a selected subagent conflict.
    await rm(join(projectDir, 'agent', 'skills'), { recursive: true, force: true });
    await writeFile(agentsPath, '# Eve Root\n', 'utf8');
    const subagentDiagnostic =
      '\u001b[33m[SKILLS_CATEGORY_DIR_CONFLICT]\u001b[39m Refusing to replace agent/subagents/planner/skills/apx: it is a category directory with nested skills (nested). Installing would delete them.\n';
    const interactiveSelectedConflict = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: 'agent',
      stderr: subagentDiagnostic,
    });
    try {
      await installAgentGuidance(
        { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
        { spawn: interactiveSelectedConflict.spawn, platform: 'linux', env: baseEnv }
      );
      expect.fail('Expected error for selected Eve subagent category conflict');
    } catch (error) {
      const message = (error as Error).message;
      expect(message).to.include('agent/subagents/planner/skills/apx');
      expect(message).to.include(eveRootRelPath);
      expect(message).to.include('AGENTS.md was not modified');
    }
    expect(await readFile(agentsPath, 'utf8')).to.equal('# Eve Root\n');

    // 4. Interactive Eve subagent-only install succeeds when Eve root has a category directory.
    const rootNestedDir = join(projectDir, 'agent', 'skills', APX_SKILL_NAME, 'nested');
    await rm(join(projectDir, 'agent', 'skills'), { recursive: true, force: true });
    await mkdir(rootNestedDir, { recursive: true });
    await writeFile(join(rootNestedDir, 'SKILL.md'), '---\nname: nested\ndescription: Nested.\n---\n', 'utf8');
    const reviewerSubdir = join('agent', 'subagents', 'reviewer');
    const subagentOnly = createMockSpawn({ code: 0, installToDir: projectDir, installSubdir: reviewerSubdir });
    const subagentOnlyResult = await installAgentGuidance(
      { projectDir, agent: 'eve', yes: false, skillSourceDir: skillDir },
      { spawn: subagentOnly.spawn, platform: 'linux', env: baseEnv }
    );
    expect(subagentOnlyResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);

    // 5. Unattended mixed [codex, eve] writing both roots succeeds despite unselected subagent category dir.
    await rm(join(projectDir, 'agent', 'skills'), { recursive: true, force: true });
    await rm(join(projectDir, '.agents'), { recursive: true, force: true });
    await writeFile(agentsPath, '# Mixed Eve\n', 'utf8');
    await writeFile(join(projectDir, 'skills.config.yaml'), 'agents:\n  default:\n    - codex\n    - eve\n', 'utf8');
    const mixedBothRoots = createMockSpawn({
      code: 0,
      installToDir: projectDir,
      installSubdir: '.agents',
      onRun: () => {
        writeFakeSkill(projectDir, 'agent');
      },
    });
    const mixedResult = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: mixedBothRoots.spawn, platform: 'linux', env: baseEnv }
    );
    expect(mixedResult.agentsAction).to.equal('updated');
    expect(await readFile(agentsPath, 'utf8')).to.include(AGENTS_MARKER_START);
  });

  it('preserves concurrent edits made to AGENTS.md while npx skills runs', async () => {
    const agentsPath = join(projectDir, 'AGENTS.md');
    await writeFile(agentsPath, '# Initial\n', 'utf8');

    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      {
        spawn: mock.spawn,
        platform: 'linux',
        onSkillsSuccess: async () => {
          await writeFile(agentsPath, '# Initial\n\nAdded concurrently while skills ran.\n', 'utf8');
        },
      }
    );

    const content = await readFile(agentsPath, 'utf8');
    expect(content).to.include('Added concurrently while skills ran.');
    expect(countOccurrences(content, AGENTS_MARKER_START)).to.equal(1);
  });

  it('reports partial success when writing AGENTS.md fails after skill installation', async () => {
    const mock = createMockSpawn({ code: 0, installToDir: projectDir });
    try {
      await installAgentGuidance(
        { projectDir, yes: true, skillSourceDir: skillDir },
        {
          spawn: mock.spawn,
          platform: 'linux',
          writeAtomic: async () => Promise.reject(new Error('EACCES: permission denied')),
        }
      );
      expect.fail('Expected write failure');
    } catch (error) {
      expect((error as Error).message).to.include('apx skill was installed');
      expect((error as Error).message).to.include('updating AGENTS.md failed');
      expect((error as Error).message).to.include('EACCES');
    }

    // Retry succeeds cleanly without duplicating block.
    const retry = createMockSpawn({ code: 0, installToDir: projectDir });
    const result = await installAgentGuidance(
      { projectDir, yes: true, skillSourceDir: skillDir },
      { spawn: retry.spawn, platform: 'linux' }
    );
    expect(result.agentsAction).to.equal('created');
  });

  it('exposes command help without checking npx or requiring org auth', () => {
    const binRun = join(buildCli(), 'bin', 'run.js');
    const result = spawnSync(process.execPath, [binRun, 'apx', 'agents', 'install', '--help'], {
      cwd: projectDir,
      encoding: 'utf8',
      env: { ...process.env, PATH: '', SF_DISABLE_LOG_FILE: 'true', FORCE_COLOR: '0' },
    });

    expect(result.status, result.stderr || result.stdout).to.equal(0);
    expect(result.stdout).to.include('sf apx agents install');
    expect(result.stdout).to.include('--agent');
    expect(result.stdout).to.include('--yes');
  });

  it('runs the oclif command class using cwd and returns structured JSON', async () => {
    const originalCwd = process.cwd();
    const originalPath = process.env.PATH;
    const originalRecordFile = process.env.APX_TEST_RECORD_FILE;
    const stubDir = join(tempRoot, 'stub bin');
    const recordPath = join(tempRoot, 'npx-record.json');
    const stubCliSource = [
      "const fs = require('node:fs');",
      "const path = require('node:path');",
      'const cwd = process.cwd();',
      'const args = process.argv.slice(2);',
      'const recordFile = process.env.APX_TEST_RECORD_FILE;',
      'if (recordFile) fs.writeFileSync(recordFile, JSON.stringify({ cwd, args }), "utf8");',
      "const targetSkillDir = path.join(cwd, '.agents', 'skills', 'apx');",
      'fs.mkdirSync(targetSkillDir, { recursive: true });',
      'fs.writeFileSync(path.join(targetSkillDir, "SKILL.md"), "---\\nname: apx\\ndescription: Stub skill.\\n---\\n", "utf8");',
      'process.stdout.write(JSON.stringify([{ name: "apx", status: "installed", path: targetSkillDir, scope: "project", agents: ["Codex"], mode: "copy" }]) + "\\n");',
      '',
    ].join('\n');

    await mkdir(stubDir, { recursive: true });
    await writeFile(join(stubDir, 'package.json'), '{"type":"commonjs"}\n', 'utf8');
    if (process.platform === 'win32') {
      const cliJsPath = join(stubDir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
      await mkdir(join(stubDir, 'node_modules', 'npm', 'bin'), { recursive: true });
      await writeFile(cliJsPath, stubCliSource, 'utf8');
      await writeFile(join(stubDir, 'npx.cmd'), '@echo off\r\nexit /b 1\r\n', 'utf8');
    } else {
      const quoteForSh = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;
      const cliJsPath = join(stubDir, 'npx-cli.js');
      await writeFile(cliJsPath, stubCliSource, 'utf8');
      const stubScript = ['#!/bin/sh', `exec ${quoteForSh(process.execPath)} ${quoteForSh(cliJsPath)} "$@"`, ''].join(
        '\n'
      );
      await writeFile(join(stubDir, 'npx'), stubScript, { mode: 0o755 });
    }

    try {
      const realProjectDir = await realpath(projectDir);
      process.chdir(projectDir);
      process.env.PATH = originalPath ? `${stubDir}${delimiter}${originalPath}` : stubDir;
      process.env.APX_TEST_RECORD_FILE = recordPath;

      const result = await ApxAgentsInstall.run(['--agent', 'codex', '--yes', '--json']);
      expect(await realpath(result.projectDir)).to.equal(realProjectDir);
      expect(result.agentsAction).to.equal('created');
      expect(result.skillsInstalled).to.equal(true);
      expect(result.agent).to.equal('codex');

      const recorded = JSON.parse(await readFile(recordPath, 'utf8')) as { cwd: string; args: string[] };
      expect(await realpath(recorded.cwd)).to.equal(realProjectDir);
      expect(recorded.args).to.deep.equal(
        buildSkillsArgs({ skillSourceDir: resolve(resolveSkillSourceDir()), agent: 'codex', yes: true })
      );

      expect(await readFile(join(projectDir, 'AGENTS.md'), 'utf8')).to.include(AGENTS_MARKER_START);
      expect(await readFile(join(projectDir, '.agents', 'skills', APX_SKILL_NAME, 'SKILL.md'), 'utf8')).to.include(
        'name: apx'
      );

      const second = await ApxAgentsInstall.run(['--agent', 'codex', '--yes']);
      expect(second.agentsAction).to.equal('unchanged');

      await writeFile(join(projectDir, 'AGENTS.md'), '# Updated\n', 'utf8');
      const third = await ApxAgentsInstall.run(['--agent', 'codex', '--yes']);
      expect(third.agentsAction).to.equal('updated');

      if (process.platform === 'win32') {
        const shimDir = join(tempRoot, 'shim bin');
        const shimCliPath = join(shimDir, 'shim-cli.js');
        const shimRecordPath = join(tempRoot, 'shim-record.json');
        const shimProjectDir = join(tempRoot, 'shim project');
        await mkdir(shimDir, { recursive: true });
        await mkdir(shimProjectDir, { recursive: true });
        await writeFile(join(shimDir, 'package.json'), '{"type":"commonjs"}\n', 'utf8');
        await writeFile(shimCliPath, stubCliSource, 'utf8');
        await writeFile(join(shimDir, 'npx.cmd'), `@echo off\r\n"${process.execPath}" "${shimCliPath}" %*\r\n`, 'utf8');

        const shimEnv: NodeJS.ProcessEnv = { ...process.env, APX_TEST_RECORD_FILE: shimRecordPath };
        delete shimEnv.Path;
        shimEnv.PATH = shimDir;

        const shimResult = await installAgentGuidance(
          { projectDir: shimProjectDir, agent: 'codex', yes: true, skillSourceDir: skillDir },
          { env: shimEnv }
        );
        const realShimProjectDir = await realpath(shimProjectDir);
        const shimRecorded = JSON.parse(await readFile(shimRecordPath, 'utf8')) as { cwd: string; args: string[] };

        expect(shimResult.agentsAction).to.equal('created');
        expect(await realpath(shimRecorded.cwd)).to.equal(realShimProjectDir);
        expect(shimRecorded.args).to.deep.equal(
          buildSkillsArgs({ skillSourceDir: resolve(skillDir), agent: 'codex', yes: true })
        );
        expect(await readFile(join(shimProjectDir, 'AGENTS.md'), 'utf8')).to.include(AGENTS_MARKER_START);
        expect(
          await readFile(join(shimProjectDir, '.agents', 'skills', APX_SKILL_NAME, 'SKILL.md'), 'utf8')
        ).to.include('name: apx');
      }
    } finally {
      process.chdir(originalCwd);
      if (originalPath === undefined) delete process.env.PATH;
      else process.env.PATH = originalPath;
      if (originalRecordFile === undefined) delete process.env.APX_TEST_RECORD_FILE;
      else process.env.APX_TEST_RECORD_FILE = originalRecordFile;
    }
  });
});
