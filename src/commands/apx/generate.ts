import { generate, type AepCommandResult } from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { runGeneration } from '../../adapters/generation.js';
import { ApxCommand } from '../../aep/apxCommand.js';
import { flagWasSupplied } from '../../aep/commandSupport.js';

import {
  at4dxFlag,
  bindingSequenceFlag,
  domainToggleFlag,
  dryRunFlag,
  fflibFlag,
  generationApiVersionFlag,
  interactiveFlag,
  optionalTargetOrgFlag,
  outputPathFlag,
  prefixFlag,
  selectorToggleFlag,
  sobjectFlag,
  unitOfWorkToggleFlag,
} from '../../aep/flags.js';
import {
  apiVersionPrompt,
  dryRunPrompt,
  flavorPrompt,
  orgPrompt,
  outputPathPrompt,
  prefixPrompt,
  sobjectPrompt,
  runInteractive,
} from '../../aep/interactive.js';
import { promptArtifactGroups, promptOptionalText, type ArtifactGroup } from '../../aep/prompting.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.generate');

const FLAG_TO_GROUP = {
  selector: 'selector',
  domain: 'domain',
  'unit-of-work': 'unitOfWork',
} as const satisfies Record<string, ArtifactGroup>;

export default class ApxGenerate extends ApxCommand<AepCommandResult> {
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
    selector: selectorToggleFlag,
    domain: domainToggleFlag,
    'unit-of-work': unitOfWorkToggleFlag,
    'dry-run': dryRunFlag,
    interactive: interactiveFlag,
  };

  public async run(): Promise<AepCommandResult> {
    const parsed = await this.parse(ApxGenerate);
    const { flags } = parsed;
    const lockedGroups = new Set(
      Object.entries(FLAG_TO_GROUP)
        .filter(([flag]) => flagWasSupplied(parsed, flags, [flag]))
        .map(([, group]) => group)
    );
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
        {
          key: 'artifact-groups',
          suppliedKeys: Object.keys(FLAG_TO_GROUP),
          requireAllSupplied: true,
          prompt: () =>
            promptArtifactGroups(
              { selector: flags.selector, domain: flags.domain, unitOfWork: flags['unit-of-work'] },
              lockedGroups,
              messages.getMessage('errorNothingSelected')
            ),
          assign: (_flags, selected): Record<string, unknown> =>
            Object.fromEntries(
              Object.entries(FLAG_TO_GROUP)
                .filter(([, group]) => !lockedGroups.has(group))
                .map(([flag, group]) => [flag, Array.isArray(selected) && selected.includes(group)])
            ),
        },
        dryRunPrompt(flags['dry-run']),
      ],
      required: ['target-org', 'sobject'],
      dispatch: (resolved, log) => runGeneration(generate, resolved, log),
    });
  }
}
