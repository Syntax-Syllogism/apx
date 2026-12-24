import { generateSelectorMethod, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../../../adapters/generation.js';
import { ApxCommand } from '../../../../aep/apxCommand.js';

import {
  generationApiVersionFlag,
  classNameFlag,
  dryRunFlag,
  interactiveFlag,
  outputPathFlag,
  selectorClassNameFlag,
  sobjectFlag,
} from '../../../../aep/flags.js';
import {
  apiVersionPrompt,
  dryRunPrompt,
  outputPathPrompt,
  requiredTextPrompt,
  sobjectPrompt,
  runInteractive,
} from '../../../../aep/interactive.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate.selector.method');

export default class ApxGenerateSelectorMethod extends ApxCommand<AepCommandResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    sobject: sobjectFlag,
    'class-name': classNameFlag,
    'sobject-selector-class-name': selectorClassNameFlag,
    'api-version': generationApiVersionFlag,
    'output-path': outputPathFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerateSelectorMethod);
    const { flags } = parsed;
    return runInteractive({
      command: this,
      parsed,
      prompts: [
        sobjectPrompt(),
        requiredTextPrompt('class-name', 'Class name'),
        requiredTextPrompt('sobject-selector-class-name', 'SObject selector class name'),
        apiVersionPrompt(),
        outputPathPrompt(flags['output-path']),
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['sobject', 'class-name', 'sobject-selector-class-name'],
      dispatch: (resolved, log) => runGeneration(generateSelectorMethod, resolved, log),
    });
  }
}
