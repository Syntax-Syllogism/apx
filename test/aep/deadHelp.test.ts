import { readFileSync } from 'node:fs';
import { BINDING_SOURCES, ENTRY_INTERFACES, ENTRY_METHOD_ANNOTATIONS } from '@syntax-syllogism/apx-core';
import { expect } from 'chai';
import { canonicalInterfaces } from '../../src/aep/deadHelp.js';
import ApxDead from '../../src/commands/apx/dead.js';

describe('dead-code help and documentation drift', () => {
  const description = ApxDead.description;
  const message = readFileSync('messages/apx.dead.md', 'utf8');
  const doc = readFileSync('docs/dead-code.md', 'utf8');

  it('composes ApxDead.description from apx-core exports without leftover placeholders', () => {
    expect(description).to.not.include('%s');
    expect(message).to.include('%s');
  });

  it('documents every entry-point annotation and canonical interface from apx-core', () => {
    for (const annotation of ENTRY_METHOD_ANNOTATIONS) {
      expect(description, `ApxDead.description is missing @${annotation}`).to.include(`@${annotation}`);
      expect(doc, `docs/dead-code.md is missing @${annotation}`).to.include(`@${annotation}`);
    }
    for (const iface of canonicalInterfaces(ENTRY_INTERFACES)) {
      expect(description, `ApxDead.description is missing ${iface}`).to.include(iface);
      expect(doc, `docs/dead-code.md is missing ${iface}`).to.include(iface);
    }
  });

  it('does not duplicate unqualified interface aliases in ApxDead.description', () => {
    const qualified = ENTRY_INTERFACES.filter((name) => name.includes('.'));
    const aliases = ENTRY_INTERFACES.filter(
      (name) => !name.includes('.') && qualified.some((candidate) => candidate.endsWith(`.${name}`))
    );
    for (const alias of aliases) {
      const pattern = new RegExp(`(?<!\\.)\\b${alias}\\b`);
      expect(description, `ApxDead.description duplicated unqualified alias ${alias}`).to.not.match(pattern);
    }
  });

  it('documents every binding object from apx-core', () => {
    for (const source of BINDING_SOURCES) {
      expect(description, `ApxDead.description is missing ${source.object}`).to.include(source.object);
      expect(doc, `docs/dead-code.md is missing ${source.object}`).to.include(source.object);
    }
  });
});
