import { ConfigAggregator, OrgConfigProperties, type Org } from '@salesforce/core';
import { resolveOutputBase, resolveProjectApiVersion, type AepCommandResult } from '@syntax-syllogism/apx-core';
import {
  assertInteractiveTty,
  requireFlagValue,
  resolveFlagsInteractively,
  resolveOrg,
  type InteractiveParse,
  type InteractivePrompt,
} from './commandSupport.js';
import { promptBoolean, promptFlavor, promptOptionalText, promptText } from './prompting.js';

const configuredTargetOrg = async (): Promise<string | undefined> => {
  const config = await ConfigAggregator.create();
  const value = config.getPropertyValue(OrgConfigProperties.TARGET_ORG);
  return typeof value === 'string' && value.trim() ? value : undefined;
};

export const orgPrompt = (optional = false): InteractivePrompt => ({
  key: 'target-org',
  prompt: async (): Promise<Org | undefined> => {
    const defaultOrg = await configuredTargetOrg();
    if (optional) {
      const message = defaultOrg
        ? 'Target org username or alias (Enter to accept configured default, clear to skip)'
        : 'Target org username or alias (leave blank to skip)';
      const alias = await promptOptionalText(message, defaultOrg);
      return alias ? resolveOrg(alias) : undefined;
    }
    return resolveOrg(requireFlagValue(await promptText('Target org username or alias', defaultOrg), '--target-org'));
  },
});

export const requiredTextPrompt = (key: string, message: string): InteractivePrompt => ({
  key,
  prompt: async () => requireFlagValue(await promptText(message), `--${key}`),
});

export const sobjectPrompt = (): InteractivePrompt => requiredTextPrompt('sobject', 'SObject API name');

export const flavorPrompt = (): InteractivePrompt => ({
  key: 'flavor',
  suppliedKeys: ['at4dx', 'fflib'],
  prompt: promptFlavor,
  assign: (_flags, value) => ({ at4dx: value === 'at4dx', fflib: value === 'fflib' }),
});

export const apiVersionPrompt = (): InteractivePrompt => ({
  key: 'api-version',
  prompt: async () => promptOptionalText('API version', await resolveProjectApiVersion()),
});

export const outputPathPrompt = (defaultValue: string): InteractivePrompt => ({
  key: 'output-path',
  prompt: () => promptText('Output path', defaultValue),
});

export const prefixPrompt = (defaultValue?: string): InteractivePrompt => ({
  key: 'prefix',
  prompt: () => promptOptionalText('Class prefix', defaultValue),
});

export const dryRunPrompt = (defaultValue: boolean): InteractivePrompt => ({
  key: 'dry-run',
  prompt: () => promptBoolean('Dry run', defaultValue),
});

type GenerationFlags = Record<string, unknown> & { interactive?: boolean; 'output-path'?: string };

export const runInteractive = async <T extends GenerationFlags>({
  command,
  parsed,
  prompts,
  required,
  confirmMessage = 'Generate with these values?',
  dispatch,
}: {
  command: {
    log: (message: string) => void;
    confirm: (options: { message: string; defaultAnswer: boolean }) => Promise<boolean>;
    jsonEnabled: () => boolean;
  };
  parsed: InteractiveParse<T>;
  prompts: readonly InteractivePrompt[];
  required: ReadonlyArray<Extract<keyof T, string>>;
  confirmMessage?: string;
  dispatch: (flags: T, log?: (message: string) => void) => Promise<AepCommandResult>;
}): Promise<AepCommandResult> => {
  let { flags } = parsed;
  assertInteractiveTty(Boolean(flags.interactive));
  if (flags.interactive) {
    const resolved = await resolveFlagsInteractively(parsed, prompts, {
      log: (message) => command.log(message),
      confirm: () => command.confirm({ message: confirmMessage, defaultAnswer: false }),
    });
    flags = resolved.flags;
    if (!resolved.confirmed) {
      const baseDir = await resolveOutputBase(requireFlagValue(flags['output-path'], '--output-path'));
      return { baseDir, created: [], skipped: [] };
    }
  }
  for (const key of required) requireFlagValue(flags[key], `--${key}`);
  return dispatch(flags, command.jsonEnabled() ? undefined : (message): void => command.log(message));
};
