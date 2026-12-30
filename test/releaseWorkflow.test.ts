import { readFileSync } from 'node:fs';
import { expect } from 'chai';

describe('publish workflow', () => {
  const workflow = readFileSync('.github/workflows/publish.yml', 'utf8').replaceAll('\r\n', '\n');
  const buildJob = workflow.slice(workflow.indexOf('\n  build:\n'), workflow.indexOf('\n  publish:\n'));
  const steps = buildJob.split(/\n {6}- /);
  const install = steps.findIndex((step) => /^ +run: npm --prefix docs-site ci$/m.test(step));
  const test = steps.findIndex((step) => /^ +run: yarn test$/m.test(step));

  it('installs the docs-site dependencies before the release tests', () => {
    expect(install).to.be.greaterThan(-1);
    expect(test).to.be.greaterThan(install);
  });

  it('requires the CLI reference check in the release test step', () => {
    expect(steps[test]).to.match(/^ +env:\n +APX_REQUIRE_CLI_REFERENCE: '1'$/m);
  });
});
