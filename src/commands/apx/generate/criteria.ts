import { generateCriteria, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../../adapters/generation.js';
import { ApxCommand } from '../../../aep/apxCommand.js';

import {
  generationApiVersionFlag,
  criteriaClassNameFlag,
  descriptionFlag,
  dryRunFlag,
  interactiveFlag,
  orderFlag,
  outputPathFlag,
  processNameFlag,
  sobjectFlag,
  triggerOperationFlag,
} from '../../../aep/flags.js';
import {
  apiVersionPrompt,
  dryRunPrompt,
  outputPathPrompt,
  requiredTextPrompt,
  sobjectPrompt,
  runInteractive,
} from '../../../aep/interactive.js';
import { promptOptionalText, promptText, promptTriggerOperation } from '../../../aep/prompting.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate.criteria');

export default class ApxGenerateCriteria extends ApxCommand<AepCommandResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    sobject: sobjectFlag,
    'class-name': criteriaClassNameFlag,
    'trigger-operation': triggerOperationFlag,
    order: orderFlag,
    'process-name': processNameFlag,
    description: descriptionFlag,
    'api-version': generationApiVersionFlag,
    'output-path': outputPathFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerateCriteria);
    const { flags } = parsed;
    return runInteractive({
      command: this,
      parsed,
      prompts: [
        sobjectPrompt(),
        requiredTextPrompt('class-name', 'Class name'),
        { key: 'trigger-operation', prompt: promptTriggerOperation },
        { key: 'order', prompt: () => promptText('Order', flags.order ?? '10.1') },
        { key: 'process-name', prompt: () => promptOptionalText('Process name', flags['process-name']) },
        { key: 'description', prompt: () => promptOptionalText('Description', flags.description) },
        apiVersionPrompt(),
        outputPathPrompt(flags['output-path']),
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['sobject', 'class-name'],
      dispatch: (resolved, log) => runGeneration(generateCriteria, resolved, log),
    });
  }
}
