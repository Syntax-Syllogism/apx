import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { dead, type DeadClassFinding, type DeadUseCaseResult } from '@syntax-syllogism/apx-core';
import { expect } from 'chai';
import sinon from 'sinon';
import ApxDead from '../../../src/commands/apx/dead.js';

let workDir = '';
let parseStub: sinon.SinonStub | undefined;
let outputStubs:
  | {
      log: sinon.SinonStub;
      warn: sinon.SinonStub;
      table: sinon.SinonStub;
    }
  | undefined;

const finding = (overrides: Partial<DeadClassFinding> = {}): DeadClassFinding => ({
  id: 'dead',
  name: 'WeatherService',
  bucket: 'dead',
  round: 1,
  reason: 'No inbound references.',
  referrers: [],
  ...overrides,
});

const resultWith = (overrides: Partial<DeadUseCaseResult> = {}): DeadUseCaseResult => ({
  scanned: 2,
  rounds: 1,
  dead: [],
  testOnly: [],
  testOfDead: [],
  retained: [],
  suppressed: [],
  removalGroups: [],
  bindingSources: [{ object: 'ApplicationFactory_ServiceBinding__mdt', available: true, recordCount: 0 }],
  withoutSymbolTable: 0,
  ...overrides,
});

const renderedManifest = (members: string[] = ['WeatherService', 'WeatherServiceTest']) => ({
  members,
  excluded: [],
  destructiveChangesXml: '<?xml version="1.0" encoding="UTF-8"?>\n<Package>destructive</Package>\n',
  packageXml: '<?xml version="1.0" encoding="UTF-8"?>\n<Package/>\n',
});

/**
 * A connection that serves an org inventory, so the real use case classifies it and picks the manifest members.
 * Each reference is [referrer, referenced]; classes named `*Test` are test classes.
 */
const inventoryConnection = (names: string[], references: Array<[string, string]>) => {
  const complete = (records: unknown[]) => ({ done: true, totalSize: records.length, records });
  const toolingQuery = async (soql: string) => {
    if (soql.includes('NamespacePrefix')) return complete(names.map((name) => ({ Id: name, Name: name })));
    if (soql.includes('SymbolTable')) {
      return complete(
        names.map((name) => ({
          Id: name,
          SymbolTable: {
            tableDeclaration: {
              annotations: name.endsWith('Test') ? [{ name: 'IsTest' }] : [],
              modifiers: ['public'],
            },
            methods: [],
            interfaces: [],
            parentClass: '',
            innerClasses: [],
          },
        }))
      );
    }
    return complete(
      references.map(([source, target]) => ({
        MetadataComponentId: source,
        MetadataComponentName: source,
        MetadataComponentType: 'ApexClass',
        RefMetadataComponentId: target,
        RefMetadataComponentName: target,
        RefMetadataComponentType: 'ApexClass',
      }))
    );
  };
  return { tooling: { query: toolingQuery }, query: async () => complete([]), getApiVersion: () => '62.0' };
};

/** WeatherService is test-only, so under --dead-only it survives and holds back the class only it uses. */
const blockedConnection = (extraNames: string[] = ['OldHelper']) =>
  inventoryConnection(
    [...extraNames, 'WeatherFormatter', 'WeatherService', 'WeatherServiceTest'],
    [
      ['WeatherServiceTest', 'WeatherService'],
      ['WeatherService', 'WeatherFormatter'],
    ]
  );

const blockedFormatter = {
  name: 'WeatherFormatter',
  reason: 'referrer',
  blockedBy: [{ id: 'WeatherService', name: 'WeatherService', type: 'ApexClass' }],
};

const createOrg = (conn: unknown = { id: 'connection' }) => {
  const calls: string[] = [];
  const org = {
    refreshAuth: sinon.stub().callsFake(async () => {
      calls.push('refreshAuth');
    }),
    getConnection: sinon.stub().callsFake(() => {
      calls.push('getConnection');
      return conn;
    }),
    getUsername: (): string => 'scratch@example.com',
  };
  return { org, conn, calls };
};

const stubParse = (flags: Record<string, unknown>) => {
  parseStub ??= sinon.stub(ApxDead.prototype as unknown as Record<string, unknown>, 'parse');
  parseStub.resetHistory();
  parseStub.resolves({ flags });
};

const flagsFor = (org: unknown, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  'target-org': org,
  classes: true,
  'destructive-manifest': false,
  'dead-only': false,
  'include-suppressed': false,
  ignore: [],
  'api-version': undefined,
  'output-path': 'generated-files',
  'dry-run': false,
  ...overrides,
});

const stubOutput = () => {
  outputStubs ??= {
    log: sinon.stub(ApxDead.prototype as unknown as Record<string, unknown>, 'log'),
    warn: sinon.stub(ApxDead.prototype as unknown as Record<string, unknown>, 'warn'),
    table: sinon.stub(ApxDead.prototype as unknown as Record<string, unknown>, 'table'),
  };
  outputStubs.log.resetHistory();
  outputStubs.warn.resetHistory();
  outputStubs.table.resetHistory();
  return outputStubs;
};

describe('apx dead', () => {
  beforeEach(() => {
    process.env.SF_DISABLE_LOG_FILE = 'true';
    workDir = mkdtempSync(join(tmpdir(), 'apx-dead-command-'));
  });

  afterEach(() => {
    sinon.restore();
    rmSync(workDir, { recursive: true, force: true });
    workDir = '';
    parseStub = undefined;
    outputStubs = undefined;
  });

  it('refreshes auth, maps flags to core options, and passes the selected connection', async () => {
    const { org, conn, calls } = createOrg();
    const run = sinon.stub(dead, 'run').resolves(resultWith());
    stubParse(
      flagsFor(org, {
        'api-version': '61.0',
        'output-path': workDir,
        'destructive-manifest': true,
        'dead-only': true,
        'include-suppressed': true,
        ignore: ['Old*', '*Legacy'],
      })
    );

    await ApxDead.run([]);

    expect(calls).to.deep.equal(['refreshAuth', 'getConnection']);
    expect(org.getConnection.calledOnceWithExactly('61.0')).to.equal(true);
    expect(run.calledOnce).to.equal(true);
    expect(run.firstCall.args[0]).to.equal(conn);
    expect(run.firstCall.args[1]).to.deep.equal({
      classes: true,
      destructiveManifest: true,
      deadOnly: true,
      includeRisky: false,
      includeSuppressed: true,
      ignore: ['Old*', '*Legacy'],
      includeEntryInterfaces: [],
      excludeEntryInterfaces: [],
      apiVersion: '61.0',
      outputPath: workDir,
      concurrency: 4,
    });
  });

  it('rejects a run without --classes before calling core', async () => {
    const { org, calls } = createOrg();
    const run = sinon.stub(dead, 'run').resolves(resultWith());
    stubParse(flagsFor(org, { classes: false }));
    let error: unknown;
    try {
      await ApxDead.run([]);
    } catch (caught) {
      error = caught;
    }

    expect(error).to.have.property('message', 'Specify --classes.');
    expect(calls).to.deep.equal([]);
    expect(run.called).to.equal(false);
  });

  it('writes the core-rendered destructive manifest and returns its paths', async () => {
    const { org } = createOrg();
    const manifest = renderedManifest();
    sinon.stub(dead, 'run').resolves(
      resultWith({
        dead: [finding()],
        testOnly: [
          finding({
            id: 'test',
            name: 'WeatherServiceTest',
            bucket: 'test-only',
            referrers: [{ id: 'dead', name: 'WeatherService', type: 'ApexClass' }],
          }),
        ],
        manifest,
      })
    );
    stubParse(flagsFor(org, { 'destructive-manifest': true, 'output-path': workDir }));

    const result = await ApxDead.run(['--json']);

    const manifestDir = join(workDir, 'dead-code');
    const manifestFiles = [join(manifestDir, 'destructiveChanges.xml'), join(manifestDir, 'package.xml')];
    expect(result.manifestDir).to.equal(manifestDir);
    expect(result.manifestFiles).to.deep.equal(manifestFiles);
    expect(result).to.not.have.property('removalGroups');
    expect(readFileSync(manifestFiles[0], 'utf8')).to.equal(manifest.destructiveChangesXml);
    expect(readFileSync(manifestFiles[1], 'utf8')).to.equal(manifest.packageXml);
  });

  it('does not write files when --classes is used without a manifest flag', async () => {
    const { org } = createOrg();
    sinon.stub(dead, 'run').resolves(resultWith({ dead: [finding()] }));
    stubParse(flagsFor(org, { 'output-path': join(workDir, 'generated-files') }));

    const result = await ApxDead.run(['--json']);

    expect(result.manifestFiles).to.equal(undefined);
    expect(existsSync(join(workDir, 'generated-files'))).to.equal(false);
  });

  it('preserves filesystem errors when a destructive manifest cannot be written', async () => {
    const { org } = createOrg();
    const blockedOutput = join(workDir, 'blocked');
    writeFileSync(blockedOutput, 'a file, not a directory');
    sinon.stub(dead, 'run').resolves(resultWith({ dead: [finding()], manifest: renderedManifest() }));
    stubParse(flagsFor(org, { 'destructive-manifest': true, 'output-path': blockedOutput }));
    const previousExitCode = process.exitCode;
    let caught: unknown;
    try {
      await ApxDead.run(['--json']);
    } catch (error) {
      caught = error;
    } finally {
      process.exitCode = previousExitCode;
    }
    expect(caught).to.include({ name: 'Error', code: 'ENOTDIR', exitCode: 1 });
    expect((caught as Error).message).to.include('ENOTDIR');
    expect((caught as Error).message).to.not.include('Failed to write artifact');
  });

  it('reports manifest paths without writing them in dry-run mode', async () => {
    const { org } = createOrg();
    sinon.stub(dead, 'run').resolves(resultWith({ dead: [finding()], manifest: renderedManifest() }));
    stubParse(flagsFor(org, { 'destructive-manifest': true, 'dry-run': true, 'output-path': workDir }));

    const result = await ApxDead.run(['--json']);

    const manifestDir = join(workDir, 'dead-code');
    const expectedFiles = [join(manifestDir, 'destructiveChanges.xml'), join(manifestDir, 'package.xml')];
    expect(result.wouldWrite).to.deep.equal(expectedFiles);
    expect(result).to.not.have.property('removalGroups');
    expect(result.manifestFiles).to.equal(undefined);
    expect(existsSync(manifestDir)).to.equal(false);
  });

  it('warns about incomplete dependency targets and earlier manifest files', async () => {
    const { org } = createOrg();
    const output = stubOutput();
    const manifestDir = join(workDir, 'generated-files', 'dead-code');
    const staleFiles = ['destructiveChanges.xml', 'package.xml'].map((name) => join(manifestDir, name));
    mkdirSync(manifestDir, { recursive: true });
    for (const path of staleFiles) writeFileSync(path, 'existing manifest');
    sinon.stub(dead, 'run').resolves(
      resultWith({
        retained: [
          finding({
            id: 'live',
            name: 'RetainedClass',
            bucket: 'retained',
            reason: 'Incomplete dependency data.',
          }),
        ],
        incompleteDependencyTargets: ['live'],
        manifest: renderedManifest([]),
      })
    );
    stubParse(flagsFor(org, { 'destructive-manifest': true, 'output-path': join(workDir, 'generated-files') }));

    const result = await ApxDead.run([]);

    expect(result.incompleteDependencyTargets).to.deep.equal(['live']);
    expect(result.staleFiles).to.deep.equal(staleFiles);
    expect(output.warn.args.flat()).to.include.members([
      'Incomplete dependency data. Retained classes: RetainedClass.',
      `No manifest was written. Earlier manifest files still exist:\n${staleFiles.join('\n')}`,
    ]);
    expect(staleFiles.map((path) => readFileSync(path, 'utf8'))).to.deep.equal([
      'existing manifest',
      'existing manifest',
    ]);
  });

  it('routes warning blocks to warn and report blocks to log', async () => {
    const { org } = createOrg();
    const output = stubOutput();
    sinon.stub(dead, 'run').resolves(
      resultWith({
        bindingSources: [{ object: 'ApplicationFactory_ServiceBinding__mdt', available: false, recordCount: 0 }],
        dead: [finding({ id: 'cascade', name: 'OldCascade', round: 2, reason: 'No inbound references.' })],
        testOnly: [
          finding({
            id: 'testOnly',
            name: 'WeatherService',
            bucket: 'test-only',
            referrers: [{ id: 'test', name: 'WeatherServiceTest', type: 'ApexClass' }],
          }),
        ],
        suppressed: [
          finding({
            id: 'entry',
            name: 'LiveEntry',
            bucket: 'suppressed',
            reason: 'Entry point',
            wouldBeDead: true,
          }),
        ],
        withoutSymbolTable: 1,
      })
    );
    stubParse(flagsFor(org, { 'include-suppressed': true }));

    await ApxDead.run([]);

    const warnings = output.warn.args.map(([message]) => String(message));
    expect(warnings).to.have.length(4);
    expect(warnings[0]).to.match(/^No AT4DX binding objects[^\n]*\n[\s\S]*dead\.$/);
    expect(warnings.some((message) => message.includes('Class names held as strings'))).to.equal(true);
    expect(warnings.some((message) => message.includes('round 2 or later'))).to.equal(true);
    expect(warnings.some((message) => message.includes('have no symbol table'))).to.equal(true);

    const logs = output.log.args.map(([message]) => String(message));
    expect(logs.some((message) => /^TEST-ONLY\n[\s\S]+WeatherService/.test(message))).to.equal(true);
    expect(logs.some((message) => message.startsWith('Scanned 2 classes over 1 round(s)'))).to.equal(true);
    expect(logs.some((message) => message.includes('No AT4DX binding objects'))).to.equal(false);

    const suppressedTable = logs.find((message) => message.startsWith('SUPPRESSED\n'));
    expect(suppressedTable).to.be.a('string');
    const lines = suppressedTable!.split('\n');
    expect(lines[1]).to.match(/^┌─+┬─+┬─+┐$/);
    expect(lines[2]).to.match(/^│ Class\s+│ Reason\s+│ Would Be Dead │$/);
    expect(lines.some((line) => /^│ LiveEntry\s+│ .+ │ (yes|no)\s+│$/.test(line))).to.equal(true);
    expect(output.table.called).to.equal(false);
  });

  it('keeps JSON mode quiet', async () => {
    const { org } = createOrg();
    const output = stubOutput();
    sinon.stub(dead, 'run').resolves(
      resultWith({
        bindingSources: [{ object: 'ApplicationFactory_ServiceBinding__mdt', available: false, recordCount: 0 }],
        dead: [finding({ round: 2 })],
      })
    );
    stubParse(flagsFor(org));

    const result = await ApxDead.run(['--json']);

    expect(result.dead).to.have.length(1);
    expect(output.log.called).to.equal(false);
    expect(output.warn.called).to.equal(false);
    expect(output.table.called).to.equal(false);
  });

  describe('classes excluded from the destructive manifest', () => {
    const manifestFlags = (org: unknown, overrides: Record<string, unknown> = {}) =>
      flagsFor(org, { 'destructive-manifest': true, 'dead-only': true, 'output-path': workDir, ...overrides });

    const expectExcludedReport = (output: ReturnType<typeof stubOutput>) => {
      expect(
        output.warn.args.flat().some((message) => String(message).startsWith('1 class(es) were excluded'))
      ).to.equal(true);
      const table = output.log.args.flat().find((message) => String(message).startsWith('EXCLUDED FROM MANIFEST\n'));
      expect(table).to.match(/│ WeatherFormatter\s+│ referrer\s+│ WeatherService\s+│/);
    };

    it('lists them with their blockers in JSON and leaves them out of the XML', async () => {
      const { org } = createOrg(blockedConnection());
      stubParse(manifestFlags(org));

      const result = await ApxDead.run(['--json']);

      expect(result.excluded).to.deep.equal([blockedFormatter]);
      expect(result).to.not.have.property('manifest');
      const xml = readFileSync(join(workDir, 'dead-code', 'destructiveChanges.xml'), 'utf8');
      expect(xml).to.include('<members>OldHelper</members>');
      expect(xml).to.not.include('WeatherFormatter');
    });

    for (const dryRun of [false, true]) {
      it(`prints the warning and table ${dryRun ? 'with' : 'without'} --dry-run`, async () => {
        const { org } = createOrg(blockedConnection());
        const output = stubOutput();
        stubParse(manifestFlags(org, { 'dry-run': dryRun }));

        await ApxDead.run([]);

        expectExcludedReport(output);
        expect(existsSync(join(workDir, 'dead-code'))).to.equal(!dryRun);
      });
    }

    it('reports them when every candidate is excluded and writes no manifest', async () => {
      const { org } = createOrg(blockedConnection([]));
      const output = stubOutput();
      stubParse(manifestFlags(org));

      const result = await ApxDead.run([]);

      expectExcludedReport(output);
      expect(result.excluded).to.deep.equal([blockedFormatter]);
      expect(existsSync(join(workDir, 'dead-code'))).to.equal(false);
    });

    it('reports them alongside earlier manifest files', async () => {
      const { org } = createOrg(blockedConnection([]));
      const output = stubOutput();
      const staleFile = join(workDir, 'dead-code', 'destructiveChanges.xml');
      mkdirSync(join(workDir, 'dead-code'));
      writeFileSync(staleFile, 'existing manifest');
      stubParse(manifestFlags(org));

      const result = await ApxDead.run([]);

      expect(result.staleFiles).to.deep.equal([staleFile]);
      expectExcludedReport(output);
      expect(readFileSync(staleFile, 'utf8')).to.equal('existing manifest');
    });

    it('returns an empty list when nothing is excluded', async () => {
      const { org } = createOrg(inventoryConnection(['OldHelper'], []));
      stubParse(manifestFlags(org));

      const result = await ApxDead.run(['--json']);

      expect(result.excluded).to.deep.equal([]);
    });

    it('omits the list and the report without --destructive-manifest', async () => {
      const { org } = createOrg(blockedConnection());
      const output = stubOutput();
      stubParse(flagsFor(org));

      const result = await ApxDead.run([]);

      expect(result).to.not.have.property('excluded');
      expect(output.warn.args.flat().join('\n')).to.not.include('excluded');
      expect(output.log.args.flat().join('\n')).to.not.include('EXCLUDED FROM MANIFEST');
    });
  });

  it('declares that --dead-only requires --destructive-manifest', () => {
    expect(ApxDead.flags['dead-only'].dependsOn).to.deep.equal(['destructive-manifest']);
  });
});
