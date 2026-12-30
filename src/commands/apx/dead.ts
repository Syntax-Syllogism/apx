import {
  dead,
  renderDeadCodeReportBlocks,
  resolveOutputBase,
  type DeadCodeResult,
  type DeadUseCaseResult,
} from '@syntax-syllogism/apx-core';
import { Messages } from '@salesforce/core';
import { ApxCommand } from '../../aep/apxCommand.js';
import { formatBindingObjects, formatEntryAnnotations, formatEntryInterfaces } from '../../aep/deadHelp.js';
import { parseOptionsForCli, writeDeadCodeManifestForCli } from '../../aep/errors.js';
import { toOptions } from '../../adapters/options.js';

import {
  apiVersionFlag,
  classesFlag,
  deadOnlyFlag,
  deadOutputPathFlag,
  destructiveManifestFlag,
  ignoreFlag,
  includeSuppressedFlag,
  manifestDryRunFlag,
  targetOrgFlag,
} from '../../aep/flags.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.dead');

type ApxDeadResult = Omit<DeadCodeResult, 'removalGroups'> & {
  /** Classes left out of the destructive manifest. Present only with `--destructive-manifest`. */
  excluded?: NonNullable<DeadUseCaseResult['manifest']>['excluded'];
};

export default class ApxDead extends ApxCommand<ApxDeadResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description', [
    formatBindingObjects(),
    formatEntryAnnotations(),
    formatEntryInterfaces(),
  ]);
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    'target-org': targetOrgFlag,
    classes: classesFlag,
    'destructive-manifest': destructiveManifestFlag,
    'dead-only': deadOnlyFlag,
    'include-suppressed': includeSuppressedFlag,
    ignore: ignoreFlag,
    'api-version': apiVersionFlag,
    'output-path': deadOutputPathFlag,
    'dry-run': manifestDryRunFlag,
  };

  public async run(): Promise<ApxDeadResult> {
    const { flags } = await this.parse(ApxDead);
    const options = parseOptionsForCli(dead.descriptor.optionsSchema, toOptions(dead.descriptor, flags));
    const org = flags['target-org'];
    await org.refreshAuth();
    const { manifest, ...analysis } = await dead.run(org.getConnection(flags['api-version']), options);
    // Core's manifest writer needs `removalGroups`; the CLI result keeps its existing fields.
    const { removalGroups, ...findings } = analysis;
    const result: ApxDeadResult = options.destructiveManifest
      ? {
          ...findings,
          ...(await writeDeadCodeManifestForCli(
            { ...analysis, manifest },
            await resolveOutputBase(options.outputPath),
            { dryRun: flags['dry-run'] }
          )),
          excluded: manifest?.excluded ?? [],
        }
      : findings;

    if (!this.jsonEnabled()) {
      // The renderer reads the exclusions from the manifest, which stays out of the returned result.
      const blocks = renderDeadCodeReportBlocks(
        { ...result, removalGroups, manifest },
        { includeSuppressed: options.includeSuppressed, deadOnly: options.deadOnly, username: org.getUsername() }
      );
      for (const block of blocks) {
        if (block.kind === 'warning') this.warn(block.text);
        else this.log(block.text);
      }
    }
    return result;
  }
}
