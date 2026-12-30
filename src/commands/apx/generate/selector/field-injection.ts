import { generateSelectorFieldInjection, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../../../adapters/generation.js';
import { ApxCommand } from '../../../../aep/apxCommand.js';

import {
  descriptionFlag,
  dryRunFlag,
  fieldsFlag,
  fieldsetNameFlag,
  interactiveFlag,
  labelFlag,
  outputPathFlag,
  parseFields,
  sobjectFlag,
} from '../../../../aep/flags.js';
import { dryRunPrompt, outputPathPrompt, sobjectPrompt, runInteractive } from '../../../../aep/interactive.js';
import { promptOptionalText, promptText } from '../../../../aep/prompting.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate.selector.field-injection');

export default class ApxGenerateSelectorFieldInjection extends ApxCommand<AepCommandResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    sobject: sobjectFlag,
    fields: fieldsFlag,
    'fieldset-name': fieldsetNameFlag,
    label: labelFlag,
    description: descriptionFlag,
    'output-path': outputPathFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerateSelectorFieldInjection);
    const { flags } = parsed;
    return runInteractive({
      command: this,
      parsed,
      prompts: [
        sobjectPrompt(),
        { key: 'fields', prompt: async () => parseFields(await promptText('Fields (comma-separated)')) },
        { key: 'fieldset-name', prompt: () => promptOptionalText('Fieldset name', flags['fieldset-name']) },
        { key: 'label', prompt: () => promptOptionalText('Label', flags.label) },
        { key: 'description', prompt: () => promptOptionalText('Description', flags.description) },
        outputPathPrompt(flags['output-path']),
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['sobject', 'fields'],
      dispatch: (resolved, log) => runGeneration(generateSelectorFieldInjection, resolved, log),
    });
  }
}
