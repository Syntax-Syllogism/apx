import { ConfigAggregator, Org } from '@salesforce/core';
import { expect } from 'chai';
import sinon from 'sinon';
import {
  assertInteractiveTty,
  flagWasSupplied,
  requireExactlyOneFlavor,
  requireFlagValue,
  resolveFlagsInteractively,
} from '../../src/aep/commandSupport.js';
import { orgPrompt, runInteractive } from '../../src/aep/interactive.js';
import { promptRuntime } from '../../src/aep/prompting.js';
import ApxGenerate from '../../src/commands/apx/generate.js';
import ApxGenerateAction from '../../src/commands/apx/generate/action.js';
import ApxGenerateCriteria from '../../src/commands/apx/generate/criteria.js';
import ApxGenerateDomain from '../../src/commands/apx/generate/domain.js';
import ApxGenerateSelector from '../../src/commands/apx/generate/selector.js';
import ApxGenerateFieldInjection from '../../src/commands/apx/generate/selector/field-injection.js';
import ApxGenerateMethod from '../../src/commands/apx/generate/selector/method.js';
import ApxGenerateService from '../../src/commands/apx/generate/service.js';
import ApxGenerateUnitOfWork from '../../src/commands/apx/generate/unitofwork.js';

describe('interactive generation support', () => {
  beforeEach(() => {
    process.env.SF_DISABLE_LOG_FILE = 'true';
  });

  afterEach(() => sinon.restore());

  it('clarifies the optional org prompt when a configured default is offered', async () => {
    const input = sinon.stub(promptRuntime, 'input');
    const config = sinon.stub(ConfigAggregator, 'create');
    const fakeOrg = {} as Org;
    sinon.stub(Org, 'create').resolves(fakeOrg);
    config.resolves({ getPropertyValue: () => 'default-org' } as unknown as ConfigAggregator);
    input.resolves('default-org');

    expect(await orgPrompt(true).prompt()).to.equal(fakeOrg);
    expect(input.firstCall.args[0]).to.include({
      message: 'Target org username or alias (Enter to accept configured default, clear to skip)',
      default: 'default-org',
    });

    config.resolves({ getPropertyValue: () => undefined } as unknown as ConfigAggregator);
    input.resolves('');
    expect(await orgPrompt(true).prompt()).to.equal(undefined);
    expect(input.secondCall.args[0]).to.include({
      message: 'Target org username or alias (leave blank to skip)',
      default: undefined,
    });
  });

  it('prompts for defaulted and missing values, summarizes them, and confirms', async () => {
    const logs: string[] = [];
    const parsed = {
      flags: { interactive: true, 'output-path': 'generated-files', at4dx: undefined },
      metadata: { flags: { 'output-path': { setFromDefault: true } } },
      raw: [],
    };
    const outputPrompt = sinon.stub().resolves('custom-output');
    const flavorPrompt = sinon.stub().resolves('at4dx');

    const result = await resolveFlagsInteractively(
      parsed,
      [
        { key: 'output-path', prompt: outputPrompt },
        { key: 'at4dx', prompt: flavorPrompt },
      ],
      { log: (message) => logs.push(message), confirm: async () => true }
    );

    expect(outputPrompt.calledOnce).to.equal(true);
    expect(flavorPrompt.calledOnce).to.equal(true);
    expect(result.confirmed).to.equal(true);
    expect(result.flags['output-path']).to.equal('custom-output');
    expect(logs.join('\n')).to.include('--output-path: custom-output');
  });

  it('recognizes command-line flags even when their values are false', () => {
    const parsed = { flags: { dryRun: false }, raw: [{ type: 'flag', flag: 'dryRun' }] };
    expect(flagWasSupplied(parsed, parsed.flags, ['dryRun'])).to.equal(true);
  });

  it('returns an empty result when confirmation is declined', async () => {
    const logs: string[] = [];
    const result = await resolveFlagsInteractively(
      { flags: { 'output-path': 'generated-files' }, metadata: { flags: {} }, raw: [] },
      [{ key: 'output-path', prompt: async () => 'unused' }],
      { log: (message) => logs.push(message), confirm: async () => false }
    );

    expect(result.confirmed).to.equal(false);
    expect(logs.at(-1)).to.equal('Generation cancelled; no files were written.');
  });

  it('replaces relaxed parser validation for required values and flavors', () => {
    expect(() => requireFlagValue(undefined, '--sobject')).to.throw('Missing required flag --sobject.');
    expect(() => requireFlagValue('  ', '--fields')).to.throw('Missing required flag --fields.');
    expect(requireFlagValue('Account', '--sobject')).to.equal('Account');
    expect(() => requireExactlyOneFlavor({})).to.throw('--at4dx');
    expect(() => requireExactlyOneFlavor({ at4dx: true, fflib: true })).to.throw('--fflib');
    expect(() => requireExactlyOneFlavor({ at4dx: true, fflib: false })).to.not.throw();
  });

  describe('runInteractive', () => {
    let tty: PropertyDescriptor | undefined;

    beforeEach(() => {
      tty = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
      Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
    });

    afterEach(() => {
      if (tty) Object.defineProperty(process.stdin, 'isTTY', tty);
      else Reflect.deleteProperty(process.stdin, 'isTTY');
    });

    const setup = (confirmed: boolean, sobject?: string) => ({
      command: { log: sinon.stub(), confirm: sinon.stub().resolves(confirmed), jsonEnabled: () => true },
      parsed: { flags: { interactive: true, 'output-path': process.cwd(), sobject } },
      prompts: [],
      required: ['sobject'] as const,
      dispatch: sinon.stub().resolves({ baseDir: 'generated', created: ['example.cls'], skipped: [] }),
    });

    it('returns the decline result without dispatching', async () => {
      const options = setup(false);
      expect(await runInteractive(options)).to.deep.equal({ baseDir: process.cwd(), created: [], skipped: [] });
      expect(options.dispatch.called).to.equal(false);
    });

    it('requires values before dispatching a confirmed generation', async () => {
      const options = setup(true);
      let caught: unknown;
      try {
        await runInteractive(options);
      } catch (error) {
        caught = error;
      }
      expect(caught).to.have.property('message', 'Missing required flag --sobject.');
      expect(options.dispatch.called).to.equal(false);
    });

    it('dispatches the flags collected from prompts', async () => {
      const options = { ...setup(true), prompts: [{ key: 'sobject', prompt: async () => 'Account' }] };
      expect(await runInteractive(options)).to.have.property('baseDir', 'generated');
      sinon.assert.calledOnceWithExactly(options.dispatch, { ...options.parsed.flags, sobject: 'Account' }, undefined);
    });
  });

  it('allows every generate command to inspect -i before required inputs are parsed', async () => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
    const commands = [
      ApxGenerate,
      ApxGenerateSelector,
      ApxGenerateDomain,
      ApxGenerateUnitOfWork,
      ApxGenerateService,
      ApxGenerateCriteria,
      ApxGenerateAction,
      ApxGenerateMethod,
      ApxGenerateFieldInjection,
    ];
    try {
      const errors = await Promise.all(
        commands.map(async (command) => {
          try {
            await command.run(['--interactive']);
            return undefined;
          } catch (error) {
            return String(error);
          }
        })
      );
      expect(errors).to.have.length(9);
      errors.forEach((error) => expect(error).to.include('requires an interactive terminal'));
    } finally {
      if (descriptor) Object.defineProperty(process.stdin, 'isTTY', descriptor);
      else delete (process.stdin as unknown as { isTTY?: boolean }).isTTY;
    }
  });

  it('rejects interactive mode without a TTY', () => {
    const descriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: false });
    try {
      expect(() => assertInteractiveTty(true)).to.throw('requires an interactive terminal');
    } finally {
      if (descriptor) Object.defineProperty(process.stdin, 'isTTY', descriptor);
      else delete (process.stdin as unknown as { isTTY?: boolean }).isTTY;
    }
  });
});
