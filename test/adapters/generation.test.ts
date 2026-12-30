import {
  generateSelector,
  generateUnitOfWork,
  type CommandDescriptor,
  type GenerationPreview,
} from '@syntax-syllogism/apx-core';
import { expect } from 'chai';
import { passesManualStepsThrough, runGeneration } from '../../src/adapters/generation.js';

const manualSteps = [
  'Please add the following binding to Application.cls (fflib_Application.UnitOfWorkFactory entry):',
  'Account.SObjectType',
];

const preview = (commandId: string): GenerationPreview => ({ commandId, baseDir: 'generated', files: [] });

describe('generation adapter', () => {
  it('passes manualSteps through when the descriptor capability is true regardless of id', async () => {
    const useCase = {
      descriptor: {
        ...generateSelector.descriptor,
        requiresOrg: 'none' as const,
        manualStepsInResult: true,
      },
      plan: async () => preview('renamed-command'),
      apply: async () => ({ baseDir: 'generated', created: [], skipped: [], manualSteps }),
    };

    const result = await runGeneration(useCase, {
      sobject: 'Account',
      at4dx: false,
      fflib: true,
    });

    expect(result.manualSteps).to.deep.equal(manualSteps);
  });

  it('omits manualSteps when the descriptor capability is false even for the unit-of-work id', async () => {
    const useCase = {
      descriptor: {
        ...generateUnitOfWork.descriptor,
        requiresOrg: 'none' as const,
        manualStepsInResult: false,
      },
      plan: async () => preview('generate-unitofwork'),
      apply: async () => ({ baseDir: 'generated', created: [], skipped: [], manualSteps }),
    };

    const lines: string[] = [];
    const result = await runGeneration(
      useCase,
      {
        sobject: 'Account',
        at4dx: true,
        fflib: false,
      },
      (line) => lines.push(line)
    );

    expect(result).to.not.have.property('manualSteps');
    expect(lines).to.include('Generated 0 files (0 skipped).');
  });

  it('returns false and omits manualSteps when the descriptor capability is absent even for unit-of-work', async () => {
    const withoutCapability: CommandDescriptor = { ...generateUnitOfWork.descriptor };
    delete withoutCapability.manualStepsInResult;

    expect(passesManualStepsThrough(withoutCapability)).to.equal(false);

    const useCase = {
      descriptor: {
        ...withoutCapability,
        requiresOrg: 'none' as const,
      },
      plan: async () => preview('generate-unitofwork'),
      apply: async () => ({ baseDir: 'generated', created: [], skipped: [], manualSteps }),
    };

    const result = await runGeneration(useCase, {
      sobject: 'Account',
      at4dx: true,
      fflib: false,
    });

    expect(result).to.not.have.property('manualSteps');
  });

  it('passes manualSteps through for the published unit-of-work descriptor', () => {
    expect(passesManualStepsThrough(generateUnitOfWork.descriptor)).to.equal(true);
  });
});
