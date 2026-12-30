import { readFileSync } from 'node:fs';
import { expect } from 'chai';

type WireitScript = {
  dependencies?: string[];
  files?: string[];
};

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  wireit: Record<string, WireitScript>;
};

describe('Wireit cache inputs', () => {
  it('invalidates test:only when the ESLint configuration changes', () => {
    expect(packageJson.wireit['test:only'].files).to.include('eslint.config.mjs');
  });

  it('fingerprints the README inputs and compiles the CLI before running tests', () => {
    expect(packageJson.wireit['test:readme'].files).to.include.members(['package.json', 'messages/**']);
    expect(packageJson.wireit['test:readme'].dependencies).to.include('compile');
    expect(packageJson.wireit['test:only'].dependencies).to.include('compile');
  });
});
