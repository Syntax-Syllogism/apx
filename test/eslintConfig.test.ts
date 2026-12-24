import { expect } from 'chai';
import { ESLint } from 'eslint';

describe('ESLint configuration', () => {
  const commandPath = 'src/commands/apx/dead.ts';

  it('enables the Salesforce command rules for TypeScript commands', async () => {
    const config = await new ESLint().calculateConfigForFile(commandPath);

    expect(config?.rules?.['sf-plugin/command-summary']).to.deep.equal([2]);
  });

  it('disables only-extend-SfCommand while keeping spread-base-flags active for commands', async () => {
    const config = await new ESLint().calculateConfigForFile(commandPath);

    expect(config?.rules?.['sf-plugin/only-extend-SfCommand']).to.deep.equal([0]);
    expect(config?.rules?.['sf-plugin/spread-base-flags']).to.deep.equal([1]);
  });

  it('reports a deliberate lint error in a TypeScript command', async () => {
    const [result] = await new ESLint().lintText('debugger;\n', { filePath: commandPath });

    const violation = result.messages.find(({ ruleId }) => ruleId === 'no-debugger');
    expect(violation).to.have.property('severity', 2);
  });
});
