import { SfError } from '@salesforce/core';
import {
  dead,
  generate,
  generateAction,
  generateCriteria,
  generateSelector,
  generateSelectorFieldInjection,
} from '@syntax-syllogism/apx-core';
import { expect } from 'chai';
import { optionFlag, toOptions } from '../../src/adapters/options.js';
import { parseOptionsForCli } from '../../src/aep/errors.js';
import { actionOrderFlag, fieldsFlag, orderFlag, parseFields } from '../../src/aep/flags.js';

const cliError = (run: () => unknown): Error => {
  try {
    run();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected an error');
};

describe('CLI option adapters', () => {
  it('maps camelCase option keys to kebab-case flags', () => {
    expect(optionFlag('sobjectSelectorClassName')).to.equal('sobject-selector-class-name');
    expect(optionFlag('outputPath')).to.equal('output-path');
  });

  it('maps the flavor booleans through the CLI rules', () => {
    const base = { sobject: 'Account', 'output-path': 'force-app' };
    expect(toOptions(generateSelector.descriptor, { ...base, at4dx: true })).to.include({
      flavor: 'at4dx',
      sobject: 'Account',
    });
    expect(toOptions(generateSelector.descriptor, { ...base, fflib: true })).to.include({ flavor: 'fflib' });
    for (const flags of [base, { ...base, at4dx: true, fflib: true }]) {
      expect(cliError(() => toOptions(generateSelector.descriptor, flags)).message).to.equal(
        'Exactly one of the following must be provided: --at4dx, --fflib'
      );
    }
  });

  it('passes parsed --fields through and invents no order defaults', async () => {
    const fields = await fieldsFlag.parse(' Name, ,Industry ', {} as never, fieldsFlag);
    expect(fields).to.deep.equal(['Name', 'Industry']);
    expect(toOptions(generateSelectorFieldInjection.descriptor, { fields }).fields).to.deep.equal(['Name', 'Industry']);
    expect(actionOrderFlag.default).to.equal('10.2');
    expect(orderFlag.default).to.equal(undefined);
    expect(toOptions(generateAction.descriptor, {}).order).to.equal(undefined);
    expect(toOptions(generateCriteria.descriptor, {}).order).to.equal(undefined);
  });

  const invalid: Array<{ name: string; parse: () => unknown; message: string }> = [
    {
      name: 'invalid order',
      parse: () =>
        parseOptionsForCli(
          generateAction.descriptor.optionsSchema,
          toOptions(generateAction.descriptor, { sobject: 'Account', 'class-name': 'A', order: 'x' })
        ),
      message: '`--order` must be a decimal-like value such as `10.1` or `10.2`.',
    },
    {
      name: 'binding name too long',
      parse: () =>
        parseOptionsForCli(
          generateCriteria.descriptor.optionsSchema,
          toOptions(generateCriteria.descriptor, {
            sobject: 'Account',
            'class-name': 'AccountNameContainsFishCriteriaWithLongName',
          })
        ),
      message: 'is longer than the 40-character Salesforce limit.',
    },
    {
      name: 'empty fields',
      parse: () =>
        parseOptionsForCli(
          generateSelectorFieldInjection.descriptor.optionsSchema,
          toOptions(generateSelectorFieldInjection.descriptor, { sobject: 'Account', fields: parseFields(' , ') })
        ),
      message: 'At least one field must be provided in --fields.',
    },
    {
      name: 'fieldset name too long',
      parse: () =>
        parseOptionsForCli(
          generateSelectorFieldInjection.descriptor.optionsSchema,
          toOptions(generateSelectorFieldInjection.descriptor, {
            sobject: 'Account',
            fields: parseFields('Name'),
            'fieldset-name': 'A'.repeat(41),
          })
        ),
      message: `The generated field set name \`${'A'.repeat(41)}\` is longer than the 40-character Salesforce limit.`,
    },
    {
      name: 'nothing selected',
      parse: () =>
        parseOptionsForCli(
          generate.descriptor.optionsSchema,
          toOptions(generate.descriptor, { sobject: 'Account', fflib: true })
        ),
      message: 'Select at least one artifact group: --selector, --domain, or --unit-of-work.',
    },
    {
      name: 'dead without --classes',
      parse: () =>
        parseOptionsForCli(dead.descriptor.optionsSchema, toOptions(dead.descriptor, { 'destructive-manifest': true })),
      message: '--destructive-manifest requires --classes.',
    },
  ];

  for (const { name, parse, message } of invalid) {
    it(`reports ${name} as the CLI's SfError text`, () => {
      const error = cliError(parse);
      expect(error).to.be.instanceOf(SfError);
      expect(error.message).to.include(message);
    });
  }

  it('leaves errors other than option validation untouched', () => {
    const failure = new Error('schema crashed');
    const schema = {
      parse: (): never => {
        throw failure;
      },
    };
    expect(cliError(() => parseOptionsForCli(schema, {}))).to.equal(failure);
  });
});
