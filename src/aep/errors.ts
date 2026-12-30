import { SfError, type Connection } from '@salesforce/core';
import {
  describeError,
  getErrorCause,
  isApxError,
  isOptionsValidationError,
  writeDeadCodeManifest,
  type DeadUseCaseResult,
  type ManifestResult,
} from '@syntax-syllogism/apx-core';

type Describer = Pick<Connection, 'describeSObject'>;

/**
 * Core omits the NOT_FOUND cause; run core work against a connection whose describe
 * failures are recorded, and rethrow the original API error for CLI error rendering.
 */
export const withCliDescribeErrors = async <C extends Describer | undefined, T>(
  conn: C,
  run: (conn: C) => Promise<T>
): Promise<T> => {
  if (!conn) return run(conn);
  let failure: unknown;
  let describeFailed = false;
  const tracked = new Proxy(conn, {
    get(target, property, receiver): unknown {
      if (property === 'describeSObject') {
        return async (name: string) => {
          try {
            return await target.describeSObject(name);
          } catch (error) {
            failure = error;
            describeFailed = true;
            throw error;
          }
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
  try {
    return await run(tracked);
  } catch (error) {
    throw describeFailed ? failure : error;
  }
};

/** Manifest writes originally exposed filesystem errors directly in the CLI. */
export const writeDeadCodeManifestForCli = async (
  result: DeadUseCaseResult,
  outputBase: string,
  options: { dryRun: boolean }
): Promise<ManifestResult> => {
  try {
    return await writeDeadCodeManifest(result, outputBase, options);
  } catch (error) {
    const cause = isApxError(error) && error.code === 'write-failed' ? getErrorCause(error) : undefined;
    throw cause ?? error;
  }
};

/** Option validation moved into core schemas; keep the CLI's SfError with the first message. */
export const parseOptionsForCli = <T>(schema: { parse(input: unknown): T }, input: unknown): T => {
  try {
    return schema.parse(input);
  } catch (error) {
    if (isOptionsValidationError(error)) throw new SfError(describeError(error).title);
    throw error;
  }
};

/** Preserve the CLI error names and codes from before the domain extraction. */
export const toCliError = (error: Error): Error => {
  if (!isApxError(error)) return error;
  if (error.code === 'sobject-not-found') return Object.assign(new Error(error.message), { name: 'NOT_FOUND' });
  const cause = error.code === 'describe-failed' ? getErrorCause(error) : undefined;
  return cause instanceof Error ? cause : new Error(error.message);
};
