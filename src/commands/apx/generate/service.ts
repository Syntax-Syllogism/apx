import { generateService, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../../adapters/generation.js';
import { ApxCommand } from '../../../aep/apxCommand.js';

import {
  at4dxFlag,
  dryRunFlag,
  fflibFlag,
  generationApiVersionFlag,
  interactiveFlag,
  optionalTargetOrgFlag,
  outputPathFlag,
  prefixFlag,
  serviceBaseNameFlag,
} from '../../../aep/flags.js';
import {
  apiVersionPrompt,
  dryRunPrompt,
  flavorPrompt,
  orgPrompt,
  outputPathPrompt,
  prefixPrompt,
  requiredTextPrompt,
  runInteractive,
} from '../../../aep/interactive.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate.service');

export default class ApxGenerateService extends ApxCommand<AepCommandResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    'target-org': optionalTargetOrgFlag,
    'service-basename': serviceBaseNameFlag,
    at4dx: at4dxFlag,
    fflib: fflibFlag,
    'api-version': generationApiVersionFlag,
    'output-path': outputPathFlag,
    prefix: prefixFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerateService);
    const { flags } = parsed;
    return runInteractive({
      command: this,
      parsed,
      prompts: [
        orgPrompt(true),
        requiredTextPrompt('service-basename', 'Service base name'),
        flavorPrompt(),
        apiVersionPrompt(),
        outputPathPrompt(flags['output-path']),
        prefixPrompt(flags.prefix),
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['service-basename'],
      dispatch: (resolved, log) => runGeneration(generateService, resolved, log),
    });
  }
}
