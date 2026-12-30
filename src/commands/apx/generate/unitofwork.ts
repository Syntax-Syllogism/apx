import { generateUnitOfWork, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../../adapters/generation.js';
import { ApxCommand } from '../../../aep/apxCommand.js';

import {
  at4dxFlag,
  bindingSequenceFlag,
  dryRunFlag,
  fflibFlag,
  generationApiVersionFlag,
  interactiveFlag,
  optionalTargetOrgFlag,
  outputPathFlag,
  prefixFlag,
  sobjectFlag,
} from '../../../aep/flags.js';
import {
  apiVersionPrompt,
  dryRunPrompt,
  flavorPrompt,
  orgPrompt,
  outputPathPrompt,
  prefixPrompt,
  sobjectPrompt,
  runInteractive,
} from '../../../aep/interactive.js';
import { promptOptionalText } from '../../../aep/prompting.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate.unitofwork');

export default class ApxGenerateUnitOfWork extends ApxCommand<AepCommandResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    'target-org': optionalTargetOrgFlag,
    sobject: sobjectFlag,
    at4dx: at4dxFlag,
    fflib: fflibFlag,
    'api-version': generationApiVersionFlag,
    'binding-sequence': bindingSequenceFlag,
    'output-path': outputPathFlag,
    prefix: prefixFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerateUnitOfWork);
    const { flags } = parsed;
    return runInteractive({
      command: this,
      parsed,
      prompts: [
        orgPrompt(),
        sobjectPrompt(),
        flavorPrompt(),
        apiVersionPrompt(),
        { key: 'binding-sequence', prompt: () => promptOptionalText('Binding sequence', flags['binding-sequence']) },
        outputPathPrompt(flags['output-path']),
        prefixPrompt(flags.prefix),
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['target-org', 'sobject'],
      dispatch: (resolved, log) => runGeneration(generateUnitOfWork, resolved, log),
    });
  }
}
