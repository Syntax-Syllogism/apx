import { expect } from 'chai';
import {
  actionOrderFlag,
  apiVersionFlag,
  deadOutputPathFlag,
  generationApiVersionFlag,
  optionalTargetOrgFlag,
  orderFlag,
  outputPathFlag,
  targetOrgFlag,
} from '../../src/aep/flags.js';
import ApxDead from '../../src/commands/apx/dead.js';
import ApxGenerate from '../../src/commands/apx/generate.js';
import ApxGenerateAction from '../../src/commands/apx/generate/action.js';
import ApxGenerateCriteria from '../../src/commands/apx/generate/criteria.js';
import ApxGenerateDomain from '../../src/commands/apx/generate/domain.js';
import ApxGenerateSelector from '../../src/commands/apx/generate/selector.js';
import ApxGenerateFieldInjection from '../../src/commands/apx/generate/selector/field-injection.js';
import ApxGenerateSelectorMethod from '../../src/commands/apx/generate/selector/method.js';
import ApxGenerateService from '../../src/commands/apx/generate/service.js';
import ApxGenerateUnitOfWork from '../../src/commands/apx/generate/unitofwork.js';

type FlaggedCommand = { name: string; flags: Record<string, { summary?: string; default?: unknown }> };
const flagsOf = (command: { name: string; flags: object }): FlaggedCommand['flags'] =>
  command.flags as FlaggedCommand['flags'];

const generationCommands: FlaggedCommand[] = [
  ApxGenerate,
  ApxGenerateSelector,
  ApxGenerateDomain,
  ApxGenerateUnitOfWork,
  ApxGenerateService,
  ApxGenerateAction,
  ApxGenerateCriteria,
  ApxGenerateSelectorMethod,
  ApxGenerateFieldInjection,
];

const apiVersionCommands = generationCommands.filter((command) => command !== ApxGenerateFieldInjection);

describe('CLI flag definitions', () => {
  it('uses the generation API-version flag for every command with the flag and the connection override for dead', () => {
    for (const command of apiVersionCommands) {
      expect(flagsOf(command)['api-version'], command.name).to.equal(generationApiVersionFlag);
    }
    expect(ApxGenerateFieldInjection.flags).to.not.have.property('api-version');
    expect(ApxDead.flags['api-version']).to.equal(apiVersionFlag);
    expect(generationApiVersionFlag.summary).to.include('generated Apex metadata');
    expect(apiVersionFlag.summary).to.include('org connection');
  });

  it('gives dead its own manifest-folder output-path summary', () => {
    expect(ApxDead.flags['output-path']).to.equal(deadOutputPathFlag);
    expect(deadOutputPathFlag.summary).to.include('Manifest folder');
    expect(deadOutputPathFlag.summary).to.not.equal(outputPathFlag.summary);
    for (const command of generationCommands) {
      expect(flagsOf(command)['output-path'], command.name).to.equal(outputPathFlag);
    }
  });

  it('uses the standard optional org flag for interactive prompts and the required flag for dead', () => {
    for (const command of [
      ApxGenerate,
      ApxGenerateSelector,
      ApxGenerateDomain,
      ApxGenerateUnitOfWork,
      ApxGenerateService,
    ]) {
      expect(flagsOf(command)['target-org'], command.name).to.equal(optionalTargetOrgFlag);
    }
    expect(ApxDead.flags['target-org']).to.equal(targetOrgFlag);
  });

  it('puts the 10.2 order default on the action flag only', () => {
    expect(ApxGenerateAction.flags.order).to.equal(actionOrderFlag);
    expect(actionOrderFlag.default).to.equal('10.2');
    expect(ApxGenerateCriteria.flags.order).to.equal(orderFlag);
    expect(orderFlag.default).to.equal(undefined);
  });
});
