import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AepCommandResult } from '@syntax-syllogism/apx-core';
import { ConfigAggregator, Org, OrgConfigProperties, SfProject } from '@salesforce/core';
import { SfCommand } from '@salesforce/sf-plugins-core';
import { expect } from 'chai';
import sinon from 'sinon';
import { promptRuntime, type ArtifactGroup } from '../../../src/aep/prompting.js';

import ApxGenerate from '../../../src/commands/apx/generate.js';
import ApxGenerateAction from '../../../src/commands/apx/generate/action.js';
import ApxGenerateCriteria from '../../../src/commands/apx/generate/criteria.js';
import ApxGenerateDomain from '../../../src/commands/apx/generate/domain.js';
import ApxGenerateService from '../../../src/commands/apx/generate/service.js';
import ApxGenerateUnitOfWork from '../../../src/commands/apx/generate/unitofwork.js';
import ApxGenerateSelector from '../../../src/commands/apx/generate/selector.js';
import ApxGenerateSelectorFieldInjection from '../../../src/commands/apx/generate/selector/field-injection.js';
import ApxGenerateSelectorMethod from '../../../src/commands/apx/generate/selector/method.js';

type GenerateCommand =
  | typeof ApxGenerate
  | typeof ApxGenerateAction
  | typeof ApxGenerateCriteria
  | typeof ApxGenerateDomain
  | typeof ApxGenerateService
  | typeof ApxGenerateUnitOfWork
  | typeof ApxGenerateSelector
  | typeof ApxGenerateSelectorFieldInjection
  | typeof ApxGenerateSelectorMethod;

const commands: Array<{ name: string; command: GenerateCommand }> = [
  { name: 'aggregate', command: ApxGenerate },
  { name: 'selector', command: ApxGenerateSelector },
  { name: 'domain', command: ApxGenerateDomain },
  { name: 'unit of work', command: ApxGenerateUnitOfWork },
  { name: 'service', command: ApxGenerateService },
  { name: 'criteria', command: ApxGenerateCriteria },
  { name: 'action', command: ApxGenerateAction },
  { name: 'selector method', command: ApxGenerateSelectorMethod },
  { name: 'selector field injection', command: ApxGenerateSelectorFieldInjection },
];

type CancelablePromise<T> = Promise<T> & { cancel: () => void };

const cancelable = <T>(value: T): CancelablePromise<T> =>
  Object.assign(Promise.resolve(value), { cancel: (): void => undefined });

const promptAnswer = (message: string, outputPath: string, commandName: string): string => {
  if (message.includes('Target org')) return commandName === 'service' ? '' : 'test-org';
  if (message === 'SObject API name') return 'Account';
  if (message === 'Service base name') return 'LimitMonitors';
  if (message === 'Class name') return commandName === 'selector method' ? 'AccountSelector' : 'AccountHandler';
  if (message === 'SObject selector class name') return 'AccountsSelector';
  if (message === 'Fields (comma-separated)') return 'Id, Name';
  if (message === 'Order') return '10.1';
  if (message === 'API version') return '62.0';
  if (message === 'Binding sequence') return '1000.0';
  if (message === 'Output path') return outputPath;
  return '';
};

type InteractiveRunOptions = {
  args?: string[];
  selectedGroups?: ArtifactGroup[];
  configuredOrg?: string;
  orgAnswer?: string;
  acceptOrgDefault?: boolean;
  acceptOrderDefault?: boolean;
};

const stubInteractiveInputs = (
  outputPath: string,
  commandName: string,
  apiVersionDefaults: Array<string | undefined>,
  orgDefaults: Array<string | undefined>,
  orderDefaults: Array<string | undefined>,
  selectedGroups: ArtifactGroup[],
  options: Pick<InteractiveRunOptions, 'orgAnswer' | 'acceptOrgDefault' | 'acceptOrderDefault'> = {}
) => {
  sinon.stub(promptRuntime, 'input').callsFake(({ message, default: defaultValue }) => {
    if (message === 'API version') apiVersionDefaults.push(defaultValue);
    if (message.includes('Target org')) {
      orgDefaults.push(defaultValue);
      if (options.acceptOrgDefault) return cancelable(defaultValue ?? '');
      if (options.orgAnswer !== undefined) return cancelable(options.orgAnswer);
    }
    if (message === 'Order') {
      orderDefaults.push(defaultValue);
      if (options.acceptOrderDefault) return cancelable(defaultValue ?? '');
    }
    return cancelable(promptAnswer(message, outputPath, commandName));
  });
  sinon.stub(promptRuntime, 'select').callsFake(({ message }) => {
    if (message === 'Flavor') return cancelable('at4dx');
    return cancelable('Before_Insert');
  });
  sinon.stub(promptRuntime, 'confirm').callsFake(() => cancelable(false));
  return sinon.stub(promptRuntime, 'checkbox').callsFake(() => cancelable(selectedGroups));
};

const stubOrg = (): sinon.SinonStub => {
  const describeSObject = sinon.stub().resolves({
    name: 'Account',
    custom: false,
    fields: [{ name: 'Id', type: 'id', filterable: true }],
  });
  const fakeOrg = {
    refreshAuth: sinon.stub().resolves(),
    getConnection: sinon.stub().returns({ describeSObject, getApiVersion: (): string => '62.0' }),
  } as unknown as Org;
  return sinon.stub(Org, 'create').resolves(fakeOrg);
};

const runInteractive = async (
  commandCase: (typeof commands)[number],
  confirmed: boolean,
  {
    args,
    selectedGroups = ['selector', 'domain', 'unitOfWork'],
    configuredOrg,
    orgAnswer,
    acceptOrgDefault,
    acceptOrderDefault,
  }: InteractiveRunOptions = {}
) => {
  const projectDir = mkdtempSync(join(tmpdir(), 'apx-interactive-command-'));
  const outputPath = 'generated';
  const apiVersionDefaults: Array<string | undefined> = [];
  const orgDefaults: Array<string | undefined> = [];
  const orderDefaults: Array<string | undefined> = [];
  sinon.stub(SfProject, 'resolveProjectPath').resolves(projectDir);
  sinon.stub(SfProject, 'resolve').resolves({
    retrieveSfProjectJson: sinon.stub().resolves({ read: sinon.stub().resolves({ sourceApiVersion: '61.0' }) }),
  } as unknown as SfProject);
  sinon.stub(ConfigAggregator, 'create').resolves({
    getInfo: () => ({ value: undefined }),
    getPropertyValue: (key: string) => (key === String(OrgConfigProperties.TARGET_ORG) ? configuredOrg : undefined),
  } as unknown as ConfigAggregator);
  const orgCreate = stubOrg();
  const checkbox = stubInteractiveInputs(
    outputPath,
    commandCase.name,
    apiVersionDefaults,
    orgDefaults,
    orderDefaults,
    selectedGroups,
    { orgAnswer, acceptOrgDefault, acceptOrderDefault }
  );
  sinon.stub(SfCommand.prototype, 'confirm').resolves(confirmed);
  if (!args) {
    sinon.stub(commandCase.command.prototype as unknown as Record<string, unknown>, 'parse').resolves({
      flags: { interactive: true, json: true, 'api-version': '59.0' },
      metadata: { flags: { 'api-version': { setFromDefault: true } } },
      raw: [],
    });
  }

  const ttyDescriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
  try {
    const result: AepCommandResult = await commandCase.command.run(['-i', ...(args ?? [])]);
    return { result, projectDir, apiVersionDefaults, orgDefaults, orderDefaults, orgCreate, checkbox };
  } catch (error) {
    await rm(projectDir, { recursive: true, force: true });
    throw error;
  } finally {
    if (ttyDescriptor) Object.defineProperty(process.stdin, 'isTTY', ttyDescriptor);
    else delete (process.stdin as unknown as { isTTY?: boolean }).isTTY;
  }
};

describe('interactive generation commands', () => {
  beforeEach(() => {
    process.env.SF_DISABLE_LOG_FILE = 'true';
  });

  afterEach(() => sinon.restore());

  for (const commandCase of commands) {
    it(`confirms and generates through ${commandCase.name}`, async () => {
      const { result, projectDir, apiVersionDefaults } = await runInteractive(commandCase, true);
      expect(result.created.length).to.be.greaterThan(0);
      expect(result.created.every((filePath: string) => existsSync(filePath))).to.equal(true);
      expect(apiVersionDefaults).to.deep.equal(commandCase.name === 'selector field injection' ? [] : ['61.0']);
      await rm(projectDir, { recursive: true, force: true });
    });

    it(`declines ${commandCase.name} without writing files`, async () => {
      const { result, projectDir } = await runInteractive(commandCase, false);
      expect(result.created).to.deep.equal([]);
      expect(result.skipped).to.deep.equal([]);
      expect(existsSync(join(projectDir, 'generated'))).to.equal(false);
      await rm(projectDir, { recursive: true, force: true });
    });
  }

  for (const { flag, group, binding } of [
    { flag: '-r', group: 'selector', binding: 'Selector' },
    { flag: '-d', group: 'domain', binding: 'Domain' },
    { flag: '-u', group: 'unitOfWork', binding: 'UnitOfWork' },
  ]) {
    it(`locks ${group} when supplied as ${flag} and generates it when no other group is selected`, async () => {
      const { result, projectDir, checkbox } = await runInteractive(commands[0], true, {
        args: [flag],
        selectedGroups: [],
      });
      try {
        expect(checkbox.calledOnce).to.equal(true);
        const config = checkbox.firstCall.args[0];
        expect(config.choices).to.deep.include({
          name: group === 'unitOfWork' ? 'unit-of-work' : group,
          value: group,
          checked: true,
          disabled: 'provided on command line',
        });
        expect(config.validate?.([])).to.equal(true);
        const bindings = result.created.filter((filePath) => filePath.includes('ApplicationFactory_'));
        expect(bindings).to.have.length(1);
        expect(bindings[0]).to.include(`ApplicationFactory_${binding}Binding.Account.md-meta.xml`);
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    });
  }

  it('skips unlocked artifact groups deselected at the checkbox', async () => {
    const { result, projectDir } = await runInteractive(commands[0], true, { selectedGroups: ['selector'] });
    try {
      expect(result.created.some((filePath) => filePath.endsWith('AccountsSelector.cls'))).to.equal(true);
      expect(
        result.created.some((filePath) => /ApplicationFactory_(Domain|UnitOfWork)Binding/.test(filePath))
      ).to.equal(false);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  const orgCommands = commands.filter(({ name }) => ['aggregate', 'selector', 'domain', 'unit of work'].includes(name));

  for (const commandCase of orgCommands) {
    it(`offers the configured default org to ${commandCase.name} and accepts it`, async () => {
      const { result, projectDir, orgDefaults, orgCreate } = await runInteractive(commandCase, true, {
        configuredOrg: 'default-org',
        acceptOrgDefault: true,
      });
      try {
        expect(orgDefaults).to.deep.equal(['default-org']);
        expect(orgCreate.calledWithExactly({ aliasOrUsername: 'default-org' })).to.equal(true);
        expect(result.created.length).to.be.greaterThan(0);
      } finally {
        await rm(projectDir, { recursive: true, force: true });
      }
    });

    it(`rejects a blank ${commandCase.name} org prompt when no default is configured`, async () => {
      let caught: unknown;
      try {
        await runInteractive(commandCase, true, { configuredOrg: undefined, orgAnswer: '' });
      } catch (error) {
        caught = error;
      }
      expect(caught).to.have.property('message', 'Missing required flag --target-org.');
    });
  }

  it('offers the configured default org to the optional service prompt and accepts it', async () => {
    const serviceCase = commands.find(({ name }) => name === 'service');
    expect(serviceCase).to.not.equal(undefined);
    const { result, projectDir, orgDefaults, orgCreate } = await runInteractive(serviceCase!, true, {
      configuredOrg: 'default-org',
      acceptOrgDefault: true,
    });
    try {
      expect(orgDefaults).to.deep.equal(['default-org']);
      expect(orgCreate.calledWithExactly({ aliasOrUsername: 'default-org' })).to.equal(true);
      expect(result.created.length).to.be.greaterThan(0);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it('skips the org prompt when --target-org is explicit', async () => {
    const { result, projectDir, orgCreate } = await runInteractive(commands[0], true, {
      args: ['-o', 'test-org', '--sobject', 'Account', '--at4dx', '--output-path', 'generated'],
    });
    try {
      const input = promptRuntime.input as unknown as sinon.SinonStub;
      const messages = input.args.map(([argument]) => String((argument as { message?: unknown }).message));
      expect(messages.some((message) => message.includes('Target org'))).to.equal(false);
      expect(orgCreate.calledWithExactly({ aliasOrUsername: 'test-org' })).to.equal(true);
      expect(result.created.length).to.be.greaterThan(0);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it('offers the action order flag default 10.2 in the interactive prompt', async () => {
    const actionCase = commands.find(({ name }) => name === 'action');
    expect(actionCase).to.not.equal(undefined);
    const { result, projectDir, orderDefaults } = await runInteractive(actionCase!, true, {
      args: ['--sobject', 'Account', '--class-name', 'SampleAction', '--output-path', 'generated'],
      acceptOrderDefault: true,
    });
    try {
      expect(orderDefaults).to.deep.equal(['10.2']);
      const binding = result.created.find((filePath) =>
        filePath.endsWith('DomainProcessBinding.SampleAction.md-meta.xml')
      );
      expect(binding).to.not.equal(undefined);
      if (binding) expect(readFileSync(binding, 'utf8')).to.include('<value xsi:type="xsd:double">10.2</value>');
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it('uses the configured default org through --target-org without -i', async () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'apx-interactive-command-'));
    sinon.stub(SfProject, 'resolveProjectPath').resolves(projectDir);
    const orgCreate = stubOrg();
    try {
      const result = await ApxGenerateDomain.run([
        '--json',
        '--sobject',
        'Account',
        '--at4dx',
        '--output-path',
        'generated',
      ]);
      expect(orgCreate.calledWithExactly({ aliasOrUsername: undefined })).to.equal(true);
      expect(result.created.length).to.be.greaterThan(0);
    } finally {
      await rm(projectDir, { recursive: true, force: true });
    }
  });
});
