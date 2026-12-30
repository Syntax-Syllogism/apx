import { BINDING_SOURCES, ENTRY_INTERFACES, ENTRY_METHOD_ANNOTATIONS } from '@syntax-syllogism/apx-core';

const formatOrList = (items: readonly string[]): string => {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0]} or ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, or ${items[items.length - 1]}`;
};

/** Core keeps qualified/unqualified aliases; help and docs list the qualified form once. */
export const canonicalInterfaces = (interfaces: readonly string[]): string[] => {
  const qualified = interfaces.filter((name) => name.includes('.'));
  return [...new Set(interfaces.map((name) => qualified.find((candidate) => candidate.endsWith(`.${name}`)) ?? name))];
};

export const formatBindingObjects = (): string => formatOrList(BINDING_SOURCES.map((source) => source.object));

export const formatEntryAnnotations = (): string =>
  formatOrList(ENTRY_METHOD_ANNOTATIONS.map((annotation) => `@${annotation}`));

export const formatEntryInterfaces = (): string => formatOrList(canonicalInterfaces(ENTRY_INTERFACES));
