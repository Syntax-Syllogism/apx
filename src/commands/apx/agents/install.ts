import { resolve } from 'node:path';
import { Messages } from '@salesforce/core';
import { Flags } from '@salesforce/sf-plugins-core';
import { ApxCommand } from '../../../aep/apxCommand.js';
import { installAgentGuidance, type AgentsInstallResult } from '../../../aep/agentInstall.js';

Messages.importMessagesDirectoryFromMetaUrl(import.meta.url);
const messages = Messages.loadMessages('@syntax-syllogism/apx', 'apx.agents.install');

export default class ApxAgentsInstall extends ApxCommand<AgentsInstallResult> {
  public static readonly summary = messages.getMessage('summary');
  public static readonly description = messages.getMessage('description');
  public static readonly examples = messages.getMessages('examples');
  public static readonly flags = {
    ...ApxCommand.flags,
    agent: Flags.string({
      char: 'a',
      summary: messages.getMessage('flags.agent.summary'),
    }),
    yes: Flags.boolean({
      char: 'y',
      default: false,
      summary: messages.getMessage('flags.yes.summary'),
    }),
  };

  public async run(): Promise<AgentsInstallResult> {
    const { flags } = await this.parse(ApxAgentsInstall);
    const result = await installAgentGuidance({
      projectDir: resolve(process.cwd()),
      agent: flags.agent,
      yes: flags.yes,
      json: this.jsonEnabled(),
    });

    if (!this.jsonEnabled()) {
      let agentsStatus = `No changes needed for ${result.agentsPath}`;
      if (result.agentsAction === 'created') agentsStatus = `Created ${result.agentsPath}`;
      else if (result.agentsAction === 'updated') agentsStatus = `Updated ${result.agentsPath}`;
      this.log(`Installed skill "${result.skillName}" via skills@${result.skillsCliVersion}.`);
      this.log(agentsStatus);
    }

    return result;
  }
}
