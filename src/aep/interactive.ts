import type { Org } from '@salesforce/core';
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

export const orgPrompt = (optional = false): InteractivePrompt => ({
  key: 'target-org',
  prompt: async (): Promise<Org | undefined> => {
    if (optional) {
      const alias = await promptOptionalText('Target org username or alias (leave blank to skip)');
      return alias ? resolveOrg(alias) : undefined;
    }
    return resolveOrg(requireFlagValue(await promptText('Target org username or alias'), '--target-org'));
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
