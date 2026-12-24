import { readFileSync } from 'node:fs';
import { expect } from 'chai';

describe('Docs theme installation', () => {
  it('locks the declared theme and its fonts to public npm packages', () => {
    const manifest = JSON.parse(readFileSync('docs-site/package.json', 'utf8')) as {
      dependencies: Record<string, string>;
    };
    const lock = JSON.parse(readFileSync('docs-site/package-lock.json', 'utf8')) as {
      packages: Record<string, { dependencies?: Record<string, string>; resolved?: string }>;
    };
    const theme = '@syntax-syllogism/docs-theme';
    const lockedTheme = lock.packages[`node_modules/${theme}`];

    expect(lock.packages[''].dependencies?.[theme]).to.equal(manifest.dependencies[theme]);
    expect(lockedTheme.resolved).to.match(/^https:\/\/registry\.npmjs\.org\//);
    expect(lockedTheme.dependencies).to.have.property('@fontsource/jetbrains-mono');
    expect(lockedTheme.dependencies).to.have.property('@fontsource/plus-jakarta-sans');
    for (const [name, entry] of Object.entries(lock.packages)) {
      if (entry.resolved) {
        expect(new URL(entry.resolved).hostname, name).to.equal('registry.npmjs.org');
      }
    }
  });
});
