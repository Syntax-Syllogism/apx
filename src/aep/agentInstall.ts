import { spawn, type SpawnOptions } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SfError } from '@salesforce/core';

/** Pinned `skills` CLI version verified for `--project --copy --no-lockfile --no-gitignore`. */
export const SKILLS_CLI_VERSION = '1.12.2';
export const SKILLS_CLI_PACKAGE = `skills@${SKILLS_CLI_VERSION}`;
export const APX_SKILL_NAME = 'apx';
export const AGENTS_FILE_NAME = 'AGENTS.md';
export const AGENTS_MARKER_START = '<!-- apx:start -->';
export const AGENTS_MARKER_END = '<!-- apx:end -->';

const SAFE_AGENT_ID = /^(?:\*|[A-Za-z0-9][A-Za-z0-9._-]*)$/;
const CMD_UNSAFE_CHARS = /[\r\n"&|<>^%!]/;
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const UTF8_BOM = '\uFEFF';
const SKILL_LOCK_FILE = '.skill-lock.json';
const FIND_SKILLS_PROMPT_KEY = 'findSkillsPrompt';
const SKIP_SCAN_DIRS = new Set(['.git', 'node_modules']);
const EVE_SUBAGENTS_DIR = join('agent', 'subagents');
const MAX_SYMLINK_DEPTH = 40;
const LOCAL_SKILLS_CONFIG_FILE = 'skills.config.yaml';
const GLOBAL_SKILLS_CONFIG_FILE = 'config.yaml';
const MAX_SKILLS_CONFIG_BYTES = 262_144;
/** Project root directories for non-universal agents in `skills@1.12.2`. */
const NON_UNIVERSAL_AGENT_ROOTS: ReadonlyMap<string, string> = new Map([
  ['adal', '.adal'],
  ['aider-desk', '.aider-desk'],
  ['astrbot', 'data'],
  ['bob', '.bob'],
  ['claude-code', '.claude'],
  ['codearts-agent', '.codeartsdoer'],
  ['codebuddy', '.codebuddy'],
  ['codemaker', '.codemaker'],
  ['continue', '.continue'],
  ['eve', 'agent'],
  ['forgecode', '.forge'],
  ['inference-sh', '.inferencesh'],
  ['jazz', '.jazz'],
  ['kode', '.kode'],
  ['lingma', '.lingma'],
  ['moxby', '.moxby'],
  ['neovate', '.neovate'],
  ['terramind', '.terramind'],
  ['tinycloud', '.tinycloud'],
  ['trae', '.trae'],
  ['trae-cn', '.trae'],
]);
/** Universal agent IDs in `skills@1.12.2`, all of which install under `.agents/skills`. */
const UNIVERSAL_AGENT_IDS = new Set([
  'amp',
  'antigravity',
  'antigravity-cli',
  'augment',
  'autohand-code',
  'cline',
  'codestudio',
  'codex',
  'command-code',
  'cortex',
  'crush',
  'cursor',
  'deepagents',
  'devin',
  'dexto',
  'droid',
  'firebender',
  'fx',
  'gemini-cli',
  'github-copilot',
  'goose',
  'grok',
  'hermes-agent',
  'junie',
  'kilo',
  'kimchi',
  'kimi-code-cli',
  'kiro-cli',
  'loaf',
  'mcpjam',
  'minimax-code',
  'mistral-vibe',
  'mux',
  'ona',
  'openclaw',
  'opencode',
  'openhands',
  'pi',
  'pochi',
  'posit-assistant',
  'promptscript',
  'qoder',
  'qoder-cn',
  'qwen-code',
  'reasonix',
  'replit',
  'roo',
  'rovodev',
  'sarvam-code',
  'tabnine-cli',
  'universal',
  'warp',
  'windsurf',
  'zcode',
  'zed',
  'zencoder',
  'zenflow',
]);
/** All top-level agent root directories used by the pinned `skills@1.12.2` CLI. */
const SKILL_AGENT_ROOTS = new Set(['.agents', ...NON_UNIVERSAL_AGENT_ROOTS.values()]);

export type AgentsAction = 'created' | 'updated' | 'unchanged';

export type AgentsInstallResult = {
  projectDir: string;
  agentsPath: string;
  agentsAction: AgentsAction;
  skillName: string;
  skillSourceDir: string;
  skillsCliVersion: string;
  skillsInstalled: boolean;
  agent?: string;
  yes: boolean;
};

export type AgentsFileSnapshot = {
  exists: boolean;
  writePath: string;
  content: string;
  rawBytes: Buffer;
  mode: number | undefined;
  isSymlink: boolean;
};

export type NpxInvocation = {
  command: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
};

export type RunSkillsResult = {
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr?: string;
};

export type SpawnLike = (command: string, args: string[], options: SpawnOptions) => ReturnType<typeof spawn>;

export type InstallAgentGuidanceOptions = {
  projectDir: string;
  agent?: string;
  yes: boolean;
  json?: boolean;
  skillSourceDir?: string;
};

export type InstallAgentGuidanceDeps = {
  spawn?: SpawnLike;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  writeAtomic?: (writePath: string, content: string, mode?: number) => Promise<void>;
  onSkillsSuccess?: () => void | Promise<void>;
};

const MISSING_NPX_MESSAGE =
  'npx was not found on PATH. Install Node.js 22 or newer (https://nodejs.org/), which includes npm and npx, or add the Node.js bin directory to PATH, then retry `sf apx agents install`.';

export const renderAgentsBlock = (): string =>
  [
    AGENTS_MARKER_START,
    '## apx',
    '',
    'Use the `apx` skill for Apex Enterprise Patterns code generation and dead-code analysis.',
    '',
    '- Generate artifacts: `sf apx generate --target-org <org> --sobject <SObject> --selector --domain --unit-of-work --at4dx` (use `--dry-run` first; `-i` prompts interactively).',
    '- Offline AT4DX generators (no org required): `sf apx generate action`, `criteria`, `selector method`, `selector field-injection`; `service` also runs offline with `--api-version`.',
    '- Find unreferenced Apex classes: `sf apx dead --target-org <org> --classes` (review before adding `--destructive-manifest`).',
    '- Run `sf apx --help` for flags, or refresh agent setup with `sf apx agents install`.',
    AGENTS_MARKER_END,
  ].join('\n');

export const resolveSkillSourceDir = (): string => fileURLToPath(new URL('../../skills/apx', import.meta.url));

export const validateAgentId = (agent: string): string => {
  const trimmed = agent.trim();
  if (!trimmed || trimmed !== agent || !SAFE_AGENT_ID.test(trimmed)) {
    throw new SfError(
      `Invalid --agent value "${agent}". Provide a non-empty agent ID containing only letters, digits, ".", "_", or "-" (or "*").`
    );
  }
  return trimmed;
};

export const buildSkillsArgs = (options: { skillSourceDir: string; agent?: string; yes?: boolean }): string[] => {
  const args = [
    '--yes',
    SKILLS_CLI_PACKAGE,
    'add',
    options.skillSourceDir,
    '--skill',
    APX_SKILL_NAME,
    '--project',
    '--copy',
    '--no-lockfile',
    '--no-gitignore',
  ];
  if (options.agent) args.push('--agent', options.agent);
  if (options.yes) args.push('--yes', '--json');
  return args;
};

const findAllIndices = (text: string, needle: string): number[] => {
  const indices: number[] = [];
  let offset = 0;
  while (offset <= text.length) {
    const found = text.indexOf(needle, offset);
    if (found === -1) break;
    indices.push(found);
    offset = found + needle.length;
  }
  return indices;
};

const assertMarkerLine = (content: string, index: number, marker: string): { lineStart: number; lineEnd: number } => {
  const prevNewline = content.lastIndexOf('\n', index - 1);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const nextNewline = content.indexOf('\n', index + marker.length);
  const rawLineEnd = nextNewline === -1 ? content.length : nextNewline;
  const lineEnd = rawLineEnd > lineStart && content[rawLineEnd - 1] === '\r' ? rawLineEnd - 1 : rawLineEnd;
  const before = content.slice(lineStart, index);
  const after = content.slice(index + marker.length, lineEnd);
  if (!/^[ \t]*$/.test(before) || !/^[ \t]*$/.test(after)) {
    throw new SfError(
      `Malformed ${AGENTS_FILE_NAME} marker: ${marker} must appear on its own line. Fix ${AGENTS_FILE_NAME} and retry.`
    );
  }
  return { lineStart, lineEnd };
};

export const findManagedBlock = (content: string): { start: number; end: number } | undefined => {
  const bomOffset = content.startsWith(UTF8_BOM) ? 1 : 0;
  const body = bomOffset ? content.slice(1) : content;
  const starts = findAllIndices(body, AGENTS_MARKER_START);
  const ends = findAllIndices(body, AGENTS_MARKER_END);

  if (starts.length === 0 && ends.length === 0) return undefined;
  if (starts.length > 1 || ends.length > 1) {
    throw new SfError(
      `Duplicate apx markers found in ${AGENTS_FILE_NAME} (${starts.length} start, ${ends.length} end). Remove duplicate markers and retry.`
    );
  }
  if (starts.length !== ends.length) {
    throw new SfError(
      `Malformed apx markers in ${AGENTS_FILE_NAME} (${starts.length} start, ${ends.length} end). Ensure one matching start/end pair and retry.`
    );
  }
  if (ends[0] < starts[0]) {
    throw new SfError(
      `Malformed apx markers in ${AGENTS_FILE_NAME}: ${AGENTS_MARKER_END} appears before ${AGENTS_MARKER_START}.`
    );
  }

  const startLine = assertMarkerLine(body, starts[0], AGENTS_MARKER_START);
  const endLine = assertMarkerLine(body, ends[0], AGENTS_MARKER_END);
  return { start: startLine.lineStart + bomOffset, end: endLine.lineEnd + bomOffset };
};

export const detectNewlineStyle = (content: string): '\n' | '\r\n' => {
  const crlfCount = (content.match(/\r\n/g) ?? []).length;
  const lfCount = (content.match(/(?<!\r)\n/g) ?? []).length;
  return crlfCount > lfCount ? '\r\n' : '\n';
};

export const mergeAgentsContent = (
  snapshot: Pick<AgentsFileSnapshot, 'exists' | 'content'>
): { content: string; action: AgentsAction; eol: '\n' | '\r\n' } => {
  const bom = snapshot.exists && snapshot.content.startsWith(UTF8_BOM) ? UTF8_BOM : '';
  const body = bom ? snapshot.content.slice(1) : snapshot.content;
  const eol = snapshot.exists ? detectNewlineStyle(body) : '\n';
  const block = renderAgentsBlock().replace(/\n/g, eol);
  const range = findManagedBlock(body);

  if (range) {
    const next = bom + body.slice(0, range.start) + block + body.slice(range.end);
    return { content: next, action: next === snapshot.content ? 'unchanged' : 'updated', eol };
  }

  if (!snapshot.exists || body.length === 0) {
    return { content: `${bom}${block}${eol}`, action: snapshot.exists ? 'updated' : 'created', eol };
  }

  let separator = `${eol}${eol}`;
  if (body.endsWith(`${eol}${eol}`)) separator = '';
  else if (body.endsWith(eol)) separator = eol;

  return { content: `${bom}${body}${separator}${block}${eol}`, action: 'updated', eol };
};

const isEnoent = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOENT';

const isEnotdir = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ENOTDIR';

const isEloop = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as NodeJS.ErrnoException).code === 'ELOOP';

export const readAgentsFile = async (agentsPath: string): Promise<AgentsFileSnapshot> => {
  let entryStat;
  try {
    entryStat = await lstat(agentsPath);
  } catch (error) {
    if (isEnoent(error)) {
      return {
        exists: false,
        writePath: agentsPath,
        content: '',
        rawBytes: Buffer.alloc(0),
        mode: undefined,
        isSymlink: false,
      };
    }
    throw error;
  }

  const isSymlink = entryStat.isSymbolicLink();
  let writePath = agentsPath;
  let targetStat = entryStat;

  if (isSymlink) {
    try {
      writePath = await realpath(agentsPath);
      targetStat = await stat(writePath);
    } catch (error) {
      if (isEnoent(error)) {
        throw new SfError(
          `${AGENTS_FILE_NAME} at ${agentsPath} is a broken symlink. Fix or remove the symlink and retry.`
        );
      }
      throw error;
    }
  }

  if (!targetStat.isFile()) {
    throw new SfError(`${AGENTS_FILE_NAME} at ${agentsPath} is not a regular file.`);
  }

  const rawBytes = await readFile(writePath);
  let content: string;
  try {
    content = UTF8_DECODER.decode(rawBytes);
  } catch {
    throw new SfError(`${AGENTS_FILE_NAME} at ${agentsPath} is not valid UTF-8. Fix its encoding and retry.`);
  }

  // Validate marker pairs before invoking external commands.
  findManagedBlock(content);

  return {
    exists: true,
    writePath,
    content,
    rawBytes,
    mode: targetStat.mode & 0o777,
    isSymlink,
  };
};

export const writeFileAtomic = async (writePath: string, content: string, mode?: number): Promise<void> => {
  const dir = dirname(writePath);
  const tmpPath = join(dir, `.${AGENTS_FILE_NAME}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`);
  // Create the temp file with restrictive permissions before writing so existing private files are never exposed.
  const initialMode = mode !== undefined ? 0o600 : 0o666;
  let handle: Awaited<ReturnType<typeof open>> | undefined;
  try {
    handle = await open(tmpPath, 'wx', initialMode);
    await handle.writeFile(content, 'utf8');
    if (mode !== undefined) await handle.chmod(mode);
    await handle.close();
    handle = undefined;
    await rename(tmpPath, writePath);
  } catch (error) {
    if (handle) await handle.close().catch(() => undefined);
    await unlink(tmpPath).catch(() => undefined);
    throw error;
  }
};

const quoteForCmd = (value: string): string => `"${value}"`;

export const resolveNpxInvocation = (
  args: string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  fileExists: (path: string) => boolean = existsSync
): NpxInvocation => {
  if (platform !== 'win32') {
    return { command: 'npx', args };
  }

  const pathValue = env.PATH ?? env.Path ?? '';
  const pathDirs = pathValue
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);

  for (const dir of pathDirs) {
    const exePath = join(dir, 'npx.exe');
    if (fileExists(exePath)) {
      return { command: exePath, args };
    }
    const cmdPath = join(dir, 'npx.cmd');
    if (fileExists(cmdPath)) {
      const cliJs = join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
      if (fileExists(cliJs)) {
        return { command: process.execPath, args: [cliJs, ...args] };
      }
      if ([cmdPath, ...args].some((arg) => CMD_UNSAFE_CHARS.test(arg))) {
        throw new SfError(
          'Cannot safely pass special characters through npx.cmd shim without npx-cli.js. Install Node.js 22+ directly or run with a standard --agent ID.'
        );
      }
      const cmdLine = [quoteForCmd(cmdPath), ...args.map(quoteForCmd)].join(' ');
      return {
        command: env.ComSpec ?? 'cmd.exe',
        args: ['/d', '/s', '/c', `"${cmdLine}"`],
        windowsVerbatimArguments: true,
      };
    }
  }

  const nodeCliJs = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  if (fileExists(nodeCliJs)) {
    return { command: process.execPath, args: [nodeCliJs, ...args] };
  }

  throw new SfError(MISSING_NPX_MESSAGE);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isRegularFile = async (filePath: string): Promise<boolean> => {
  try {
    return (await stat(filePath)).isFile();
  } catch {
    return false;
  }
};

const isRealPathInside = (realParent: string, targetPath: string): boolean => {
  const rel = relative(realParent, targetPath);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

const splitRawPath = (rawPath: string): { root: string; segments: string[] } => {
  const sepPattern = process.platform === 'win32' ? /[\\/]+/ : /\/+/;
  if (isAbsolute(rawPath)) {
    const { root } = parse(rawPath);
    const rest = rawPath.slice(root.length);
    return {
      root,
      segments: rest.split(sepPattern).filter((segment) => segment.length > 0),
    };
  }
  const cwd = process.cwd();
  const { root } = parse(cwd);
  const cwdRest = cwd.slice(root.length);
  return {
    root,
    segments: [
      ...cwdRest.split(sepPattern).filter((segment) => segment.length > 0),
      ...rawPath.split(sepPattern).filter((segment) => segment.length > 0),
    ],
  };
};

const canonicalizePath = async (candidatePath: string): Promise<string> => {
  const sepPattern = process.platform === 'win32' ? /[\\/]+/ : /\/+/;
  let { root: resolvedRoot, segments: pending } = splitRawPath(candidatePath);
  const resolvedSegments: string[] = [];
  const missingSegments: string[] = [];
  let hops = 0;

  while (pending.length > 0) {
    const segment = pending.shift()!;
    if (segment === '' || segment === '.') continue;
    if (segment === '..') {
      if (missingSegments.length > 0) {
        missingSegments.pop();
      } else {
        resolvedSegments.pop();
      }
      continue;
    }
    if (missingSegments.length > 0) {
      missingSegments.push(segment);
      continue;
    }

    const nextPath =
      resolvedSegments.length > 0 ? join(resolvedRoot, ...resolvedSegments, segment) : join(resolvedRoot, segment);
    try {
      // eslint-disable-next-line no-await-in-loop
      const entryStat = await lstat(nextPath);
      if (entryStat.isSymbolicLink()) {
        hops += 1;
        if (hops > MAX_SYMLINK_DEPTH) {
          throw Object.assign(new Error(`Too many levels of symbolic links: ${candidatePath}`), { code: 'ELOOP' });
        }
        // eslint-disable-next-line no-await-in-loop
        const target = await readlink(nextPath);
        if (isAbsolute(target)) {
          const parsedTarget = parse(target);
          resolvedRoot =
            process.platform === 'win32' && parsedTarget.root === '\\' && /^[A-Za-z]:/.test(resolvedRoot)
              ? `${resolvedRoot.slice(0, 2)}\\`
              : parsedTarget.root;
          resolvedSegments.length = 0;
          const targetSegments = target.slice(parsedTarget.root.length).split(sepPattern).filter(Boolean);
          pending = [...targetSegments, ...pending];
        } else {
          const targetSegments = target.split(sepPattern).filter(Boolean);
          pending = [...targetSegments, ...pending];
        }
        continue;
      }
      resolvedSegments.push(segment);
    } catch (error) {
      if (isEnoent(error)) {
        missingSegments.push(segment);
        continue;
      }
      throw error;
    }
  }

  const existingPrefix = resolvedSegments.length > 0 ? join(resolvedRoot, ...resolvedSegments) : resolvedRoot;
  let canonicalPrefix = existingPrefix;
  try {
    // Normalize platform-specific aliases such as Windows 8.3 short paths (e.g. RUNNER~1)
    // so comparisons against realpath(projectDir) agree when trailing segments are missing.
    canonicalPrefix = await realpath(existingPrefix);
  } catch {
    // Keep the lstat-walked prefix if realpath fails.
  }
  return missingSegments.length > 0 ? join(canonicalPrefix, ...missingSegments) : canonicalPrefix;
};

type SkillsAgentsConfig = {
  include?: string[];
  exclude?: string[];
  default?: string[];
};

const isKnownAgentId = (id: string): boolean => UNIVERSAL_AGENT_IDS.has(id) || NON_UNIVERSAL_AGENT_ROOTS.has(id);

const isAgentAllowedByConfig = (agent: string, config: SkillsAgentsConfig): boolean => {
  if (config.include && !config.include.includes(agent)) return false;
  return !config.exclude?.includes(agent);
};

const isTruthyEnv = (value: string | undefined): boolean => {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true';
};

const skipSingleQuoted = (input: string, start: number): number => {
  for (let i = start + 1; i < input.length; i += 1) {
    if (input[i] === "'") {
      if (input[i + 1] === "'") i += 1;
      else return i;
    }
  }
  return -1;
};

const skipDoubleQuoted = (input: string, start: number): number => {
  for (let i = start + 1; i < input.length; i += 1) {
    if (input[i] === '\\') {
      if (i + 1 >= input.length) return -1;
      i += 1;
      continue;
    }
    if (input[i] === '"') return i;
  }
  return -1;
};

const skipQuotedToken = (input: string, start: number): number =>
  input[start] === "'" ? skipSingleQuoted(input, start) : skipDoubleQuoted(input, start);

const stripYamlComment = (line: string): string | undefined => {
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" || ch === '"') {
      const end = skipQuotedToken(line, i);
      if (end === -1) return undefined;
      i = end;
      continue;
    }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
      return line.slice(0, i);
    }
  }
  return line;
};

const parseYamlScalar = (raw: string): string | undefined => {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  if (trimmed.startsWith("'")) {
    let value = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      if (trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          value += "'";
          i += 1;
          continue;
        }
        return trimmed.slice(i + 1).trim() === '' && value.length > 0 ? value : undefined;
      }
      value += trimmed[i];
    }
    return undefined;
  }

  if (trimmed.startsWith('"')) {
    let value = '';
    for (let i = 1; i < trimmed.length; i += 1) {
      const ch = trimmed[i];
      if (ch === '\\') {
        const next = trimmed[i + 1];
        if (next === '\\' || next === '"') {
          value += next;
          i += 1;
          continue;
        }
        return undefined;
      }
      if (ch === '"') {
        return trimmed.slice(i + 1).trim() === '' && value.length > 0 ? value : undefined;
      }
      value += ch;
    }
    return undefined;
  }

  if (/^[&*!|>?%@[\]{},#]/.test(trimmed) || trimmed.includes(': ') || trimmed.endsWith(':')) {
    return undefined;
  }
  return trimmed;
};

const findTopLevelChar = (input: string, target: string): number => {
  let depth = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'" || ch === '"') {
      const end = skipQuotedToken(input, i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === '[' || ch === '{') depth += 1;
    else if (ch === ']' || ch === '}') depth -= 1;
    else if (depth === 0 && ch === target) return i;
  }
  return -1;
};

const splitFlowTokens = (input: string, allowBrackets: boolean): string[] | undefined => {
  const tokens: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "'" || ch === '"') {
      const end = skipQuotedToken(input, i);
      if (end === -1) return undefined;
      i = end;
      continue;
    }
    if (ch === '[' || ch === '{') {
      if (!allowBrackets) return undefined;
      depth += 1;
    } else if (ch === ']' || ch === '}') {
      if (!allowBrackets || depth === 0) return undefined;
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      tokens.push(input.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) return undefined;
  tokens.push(input.slice(start));
  return tokens;
};

const normalizeAgentIdList = (items: string[]): string[] | undefined => {
  const normalized: string[] = [];
  for (const item of items) {
    const id = item.trim();
    if (!id || !isKnownAgentId(id)) return undefined;
    if (!normalized.includes(id)) normalized.push(id);
  }
  return normalized;
};

const parseFlowAgentArray = (raw: string): string[] | undefined => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const tokens = splitFlowTokens(inner, false);
  if (!tokens) return undefined;
  const items: string[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i].trim();
    if (!token) {
      if (i === tokens.length - 1) continue;
      return undefined;
    }
    const parsed = parseYamlScalar(token);
    if (!parsed) return undefined;
    items.push(parsed);
  }
  return normalizeAgentIdList(items);
};

const isAgentsSubkey = (key: string): key is keyof SkillsAgentsConfig =>
  key === 'include' || key === 'exclude' || key === 'default';

const parseFlowAgentsMapping = (raw: string): SkillsAgentsConfig | undefined => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return {};
  const entries = splitFlowTokens(inner, true);
  if (!entries) return undefined;
  const result: SkillsAgentsConfig = {};
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i].trim();
    if (!entry) {
      if (i === entries.length - 1) continue;
      return undefined;
    }
    const colonIdx = findTopLevelChar(entry, ':');
    if (colonIdx === -1) return undefined;
    const key = parseYamlScalar(entry.slice(0, colonIdx));
    if (!key) return undefined;
    if (!isAgentsSubkey(key)) continue;
    if (result[key] !== undefined) return undefined;
    const list = parseFlowAgentArray(entry.slice(colonIdx + 1));
    if (!list) return undefined;
    result[key] = list;
  }
  return result;
};

const parseYamlKeyValue = (trimmed: string): { key: string; value: string } | undefined => {
  const colonIdx = findTopLevelChar(trimmed, ':');
  if (colonIdx === -1) return undefined;
  const afterColon = trimmed[colonIdx + 1];
  if (afterColon !== undefined && afterColon !== ' ' && afterColon !== '\t') return undefined;
  const key = parseYamlScalar(trimmed.slice(0, colonIdx));
  if (!key) return undefined;
  return { key, value: trimmed.slice(colonIdx + 1).trim() };
};

const countLeadingSpaces = (line: string): number | undefined => {
  let count = 0;
  for (const ch of line) {
    if (ch === ' ') count += 1;
    else if (ch === '\t') return undefined;
    else break;
  }
  return count;
};

const skipIndentedYamlLines = (lines: string[], startIndex: number, parentIndent: number): number | undefined => {
  let i = startIndex;
  while (i < lines.length) {
    const cleaned = stripYamlComment(lines[i]);
    if (cleaned === undefined) return undefined;
    if (!cleaned.trim()) {
      i += 1;
      continue;
    }
    const indent = countLeadingSpaces(cleaned);
    if (indent === undefined) return undefined;
    if (indent <= parentIndent) break;
    i += 1;
  }
  return i;
};

const parseBlockAgentList = (
  lines: string[],
  startIndex: number,
  subIndent: number
): { items: string[]; nextIndex: number } | undefined => {
  const rawItems: string[] = [];
  let seqIndent: number | undefined;
  let i = startIndex;

  while (i < lines.length) {
    const cleaned = stripYamlComment(lines[i]);
    if (cleaned === undefined) return undefined;
    const trimmed = cleaned.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed === '...') break;
    const indent = countLeadingSpaces(cleaned);
    if (indent === undefined) return undefined;
    if (indent < subIndent) break;
    if (!/^-(?:[ \t]|$)/.test(trimmed)) {
      if (indent === subIndent) break;
      return undefined;
    }
    seqIndent ??= indent;
    if (indent !== seqIndent) return undefined;
    const parsedItem = parseYamlScalar(trimmed.slice(1).trim());
    if (!parsedItem) return undefined;
    rawItems.push(parsedItem);
    i += 1;
  }

  // A bare YAML key with no block sequence items parses as null in skills@1.12.2,
  // which warns and ignores the field rather than applying an empty allowlist.
  if (rawItems.length === 0) return undefined;
  const items = normalizeAgentIdList(rawItems);
  return items ? { items, nextIndex: i } : undefined;
};

const parseSkillsAgentsBlock = (
  lines: string[],
  startIndex: number
): { config: SkillsAgentsConfig; nextIndex: number } | undefined => {
  const result: SkillsAgentsConfig = {};
  let subIndent: number | undefined;
  let i = startIndex;

  while (i < lines.length) {
    const cleaned = stripYamlComment(lines[i]);
    if (cleaned === undefined) return undefined;
    const trimmed = cleaned.trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed === '...') return { config: result, nextIndex: i };
    const indent = countLeadingSpaces(cleaned);
    if (indent === undefined) return undefined;
    if (indent === 0) return { config: result, nextIndex: i };
    subIndent ??= indent;
    if (indent !== subIndent) return undefined;

    const kv = parseYamlKeyValue(trimmed);
    if (!kv) return undefined;
    i += 1;

    if (!isAgentsSubkey(kv.key)) {
      const next = skipIndentedYamlLines(lines, i, subIndent);
      if (next === undefined) return undefined;
      i = next;
      continue;
    }

    if (result[kv.key] !== undefined) return undefined;

    if (kv.value) {
      const list = parseFlowAgentArray(kv.value);
      if (!list) return undefined;
      result[kv.key] = list;
      continue;
    }

    const parsedList = parseBlockAgentList(lines, i, subIndent);
    if (!parsedList) return undefined;
    result[kv.key] = parsedList.items;
    i = parsedList.nextIndex;
  }

  return { config: result, nextIndex: i };
};

const hasOnlyBlankOrCommentLines = (lines: string[], startIndex: number): boolean =>
  lines.slice(startIndex).every((line) => {
    const trimmed = line.trim();
    return !trimmed || trimmed.startsWith('#');
  });

const parseAgentsValue = (
  lines: string[],
  lineIndex: number,
  rawValue: string
): { config: SkillsAgentsConfig; nextIndex: number } | undefined => {
  if (!rawValue) return parseSkillsAgentsBlock(lines, lineIndex + 1);
  if (rawValue === 'null' || rawValue === '~') return { config: {}, nextIndex: lineIndex + 1 };
  const flow = parseFlowAgentsMapping(rawValue);
  return flow ? { config: flow, nextIndex: lineIndex + 1 } : undefined;
};

const parseSkillsAgentsYaml = (content: string): SkillsAgentsConfig | undefined => {
  const withoutBom = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const lines = withoutBom.replace(/\r\n?/g, '\n').split('\n');
  let sawDocStart = false;
  let sawContent = false;
  let sawAgents = false;
  let agentsConfig: SkillsAgentsConfig = {};
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmedRaw = line.trim();
    if (!trimmedRaw || trimmedRaw.startsWith('#')) {
      i += 1;
      continue;
    }
    if (trimmedRaw === '---') {
      if (sawDocStart || sawContent) return undefined;
      sawDocStart = true;
      i += 1;
      continue;
    }
    if (trimmedRaw === '...') {
      return hasOnlyBlankOrCommentLines(lines, i + 1) ? agentsConfig : undefined;
    }
    const indent = countLeadingSpaces(line);
    if (indent === undefined) return undefined;
    if (indent > 0) {
      i += 1;
      continue;
    }

    sawContent = true;
    const cleaned = stripYamlComment(line);
    if (cleaned === undefined) return undefined;
    const kv = parseYamlKeyValue(cleaned.trim());
    if (kv?.key !== 'agents') {
      i += 1;
      continue;
    }
    if (sawAgents) return undefined;
    sawAgents = true;

    const parsed = parseAgentsValue(lines, i, kv.value);
    if (!parsed) return undefined;
    agentsConfig = parsed.config;
    i = parsed.nextIndex;
  }

  return agentsConfig;
};

const getGlobalSkillsConfigPath = (env: NodeJS.ProcessEnv): string => {
  const xdgConfigHome = env.XDG_CONFIG_HOME?.trim();
  if (xdgConfigHome) return join(xdgConfigHome, 'skills', GLOBAL_SKILLS_CONFIG_FILE);
  const home = [env.HOME?.trim(), env.USERPROFILE?.trim()].find(Boolean) ?? homedir();
  return join(home, '.config', 'skills', GLOBAL_SKILLS_CONFIG_FILE);
};

const discoverSkillsConfigFile = (canonicalYamlPath: string): string | undefined => {
  if (existsSync(canonicalYamlPath)) return canonicalYamlPath;
  const ymlPath = join(
    dirname(canonicalYamlPath),
    `${canonicalYamlPath.slice(dirname(canonicalYamlPath).length + 1, -'.yaml'.length)}.yml`
  );
  if (existsSync(ymlPath)) return ymlPath;
  return undefined;
};

const readSkillsAgentsConfigFile = async (
  filePath: string,
  realProjectDir?: string
): Promise<SkillsAgentsConfig | undefined> => {
  try {
    let resolvedPath = filePath;
    if (realProjectDir) {
      resolvedPath = await realpath(filePath);
      if (!isRealPathInside(realProjectDir, resolvedPath)) return undefined;
    }
    const fileStat = await stat(resolvedPath);
    if (!fileStat.isFile() || fileStat.size > MAX_SKILLS_CONFIG_BYTES) return undefined;
    const content = await readFile(resolvedPath, 'utf8');
    return parseSkillsAgentsYaml(content);
  } catch {
    return undefined;
  }
};

const mergeSkillsAgentsConfig = (base: SkillsAgentsConfig, incoming: SkillsAgentsConfig): SkillsAgentsConfig => ({
  ...base,
  ...(incoming.include !== undefined ? { include: incoming.include } : {}),
  ...(incoming.exclude !== undefined ? { exclude: incoming.exclude } : {}),
  ...(incoming.default !== undefined ? { default: incoming.default } : {}),
});

const loadConfiguredAgents = async (
  projectDir: string,
  realProjectDir: string,
  env: NodeJS.ProcessEnv
): Promise<SkillsAgentsConfig | undefined> => {
  if (isTruthyEnv(env.SKILLS_NO_CONFIG)) return {};

  const explicitPath = env.SKILLS_CONFIG?.trim();
  if (explicitPath) {
    return readSkillsAgentsConfigFile(resolve(projectDir, explicitPath));
  }

  let merged: SkillsAgentsConfig = {};
  const globalPath = discoverSkillsConfigFile(getGlobalSkillsConfigPath(env));
  if (globalPath) {
    const parsed = await readSkillsAgentsConfigFile(globalPath);
    if (!parsed) return undefined;
    merged = mergeSkillsAgentsConfig(merged, parsed);
  }

  const localPath = discoverSkillsConfigFile(join(projectDir, LOCAL_SKILLS_CONFIG_FILE));
  if (localPath) {
    const parsed = await readSkillsAgentsConfigFile(localPath, realProjectDir);
    if (!parsed) return undefined;
    merged = mergeSkillsAgentsConfig(merged, parsed);
  }

  return merged;
};

const rootsForAgents = (agentIds: readonly string[]): { roots: string[]; checkEveSubagents: boolean } => {
  const roots = new Set<string>();
  let checkEveSubagents = false;
  for (const id of agentIds) {
    if (UNIVERSAL_AGENT_IDS.has(id)) {
      roots.add('.agents');
    } else {
      const dedicatedRoot = NON_UNIVERSAL_AGENT_ROOTS.get(id);
      if (dedicatedRoot) roots.add(dedicatedRoot);
      if (id === 'eve') checkEveSubagents = true;
    }
  }
  return { roots: [...roots], checkEveSubagents };
};

const shouldCheckAgentRoot = (rootName: string, projectDir: string, agent?: string): boolean => {
  if (!SKILL_AGENT_ROOTS.has(rootName)) return false;
  if (rootName !== 'data') return true;
  if (!agent || agent === '*') return true;
  return (
    existsSync(join(projectDir, 'astrbot')) ||
    existsSync(join(projectDir, 'data', 'plugins')) ||
    existsSync(join(projectDir, 'data', 'skills'))
  );
};

const getEffectiveExpectedRoots = (
  agent?: string,
  configuredAgents?: SkillsAgentsConfig
): { roots: string[]; checkEveSubagents: boolean } | undefined => {
  if (agent && agent !== '*' && isKnownAgentId(agent)) {
    return rootsForAgents([agent]);
  }
  if (agent === '*') {
    return undefined;
  }
  if (configuredAgents?.default?.length) {
    const allowedDefaults = configuredAgents.default.filter((id) => isAgentAllowedByConfig(id, configuredAgents));
    if (allowedDefaults.length > 0) {
      return rootsForAgents(allowedDefaults);
    }
  }
  return undefined;
};

const getTargetSkillRoots = (
  projectDir: string,
  agent?: string,
  configuredAgents?: SkillsAgentsConfig
): { roots: string[]; checkEveSubagents: boolean } => {
  const effective = getEffectiveExpectedRoots(agent, configuredAgents);
  if (effective) return effective;

  if (configuredAgents && (configuredAgents.include !== undefined || configuredAgents.exclude !== undefined)) {
    const allKnownIds = [...UNIVERSAL_AGENT_IDS, ...NON_UNIVERSAL_AGENT_ROOTS.keys()];
    const allowedIds = allKnownIds.filter((id) => isAgentAllowedByConfig(id, configuredAgents));
    const { roots, checkEveSubagents } = rootsForAgents(allowedIds);
    return {
      roots: roots.filter((root) => shouldCheckAgentRoot(root, projectDir, agent)),
      checkEveSubagents,
    };
  }

  const roots = [...SKILL_AGENT_ROOTS].filter((root) => shouldCheckAgentRoot(root, projectDir, agent));
  return { roots, checkEveSubagents: true };
};

const assertPathContained = async (candidatePath: string, realProjectDir: string): Promise<void> => {
  let entryStat;
  try {
    entryStat = await lstat(candidatePath);
  } catch (error) {
    if (isEnoent(error) || isEnotdir(error)) return;
    if (isEloop(error)) {
      throw new SfError(
        `Skill path ${candidatePath} contains a symlink loop. ${AGENTS_FILE_NAME} was not modified. Replace the symlink with a directory inside ${realProjectDir} and retry \`sf apx agents install\`.`
      );
    }
    throw error;
  }

  if (!entryStat.isSymbolicLink() && !entryStat.isDirectory()) return;

  let resolvedTarget: string;
  try {
    resolvedTarget = entryStat.isSymbolicLink() ? await canonicalizePath(candidatePath) : await realpath(candidatePath);
  } catch (error) {
    if (isEloop(error)) {
      throw new SfError(
        `Skill path ${candidatePath} contains a symlink loop. ${AGENTS_FILE_NAME} was not modified. Replace the symlink with a directory inside ${realProjectDir} and retry \`sf apx agents install\`.`
      );
    }
    throw error;
  }

  if (!isRealPathInside(realProjectDir, resolvedTarget)) {
    throw new SfError(
      `Refusing to install skill "${APX_SKILL_NAME}" because ${candidatePath} resolves outside the project directory (${resolvedTarget}). ${AGENTS_FILE_NAME} was not modified. Replace the symlink with a directory inside ${realProjectDir} and retry \`sf apx agents install\`.`
    );
  }
};

const readDirEntriesSorted = async (dirPath: string): Promise<string[]> => {
  try {
    const entries = await readdir(dirPath, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    if (isEnoent(error) || isEnotdir(error)) return [];
    throw error;
  }
};

const assertSkillSubdirContained = async (baseDir: string, realProjectDir: string): Promise<void> => {
  const skillsDir = join(baseDir, 'skills');
  await assertPathContained(skillsDir, realProjectDir);
  await assertPathContained(join(skillsDir, APX_SKILL_NAME), realProjectDir);
};

const assertProjectSkillDirsContained = async (
  projectDir: string,
  agent?: string,
  env: NodeJS.ProcessEnv = process.env,
  yes = false
): Promise<void> => {
  const realProjectDir = await realpath(projectDir);
  const configuredAgents =
    agent && agent !== '*' && isKnownAgentId(agent)
      ? undefined
      : await loadConfiguredAgents(projectDir, realProjectDir, env);
  const { roots, checkEveSubagents } = getTargetSkillRoots(projectDir, agent, configuredAgents);

  await roots.reduce<Promise<void>>(async (chain, rootName) => {
    await chain;
    const rootPath = join(projectDir, rootName);
    await assertPathContained(rootPath, realProjectDir);
    await assertSkillSubdirContained(rootPath, realProjectDir);
  }, Promise.resolve());

  // Unattended installs pass no --subagent, so skills@1.12.2 writes only to the Eve root.
  if (!checkEveSubagents || yes) return;

  const eveSubagentsDir = join(projectDir, EVE_SUBAGENTS_DIR);
  await assertPathContained(eveSubagentsDir, realProjectDir);
  const subagentEntries = await readDirEntriesSorted(eveSubagentsDir);

  await subagentEntries.reduce<Promise<void>>(async (chain, subagentName) => {
    await chain;
    const subagentPath = join(eveSubagentsDir, subagentName);
    await assertPathContained(subagentPath, realProjectDir);
    await assertSkillSubdirContained(subagentPath, realProjectDir);
  }, Promise.resolve());
};

type SkillFileStamp = {
  dev: number;
  ino: number;
  ctimeMs: number;
  mtimeMs: number;
  size: number;
};

type SkillsJsonEntry = {
  name?: unknown;
  status?: unknown;
  scope?: unknown;
  path?: unknown;
  agents?: unknown;
  reason?: unknown;
  error?: unknown;
};

const recordSkillFile = async (
  snapshot: Map<string, SkillFileStamp>,
  skillFile: string,
  realProjectDir: string
): Promise<void> => {
  try {
    const resolvedSkillFile = await realpath(skillFile);
    if (!isRealPathInside(realProjectDir, resolvedSkillFile)) return;
    const fileStat = await stat(resolvedSkillFile);
    if (!fileStat.isFile()) return;
    snapshot.set(skillFile, {
      dev: fileStat.dev,
      ino: fileStat.ino,
      ctimeMs: fileStat.ctimeMs,
      mtimeMs: fileStat.mtimeMs,
      size: fileStat.size,
    });
  } catch {
    // Ignore missing or unreadable candidate skill paths.
  }
};

const snapshotNestedSkillDirs = async (
  snapshot: Map<string, SkillFileStamp>,
  parentDir: string,
  realProjectDir: string,
  skipNames?: Set<string>
): Promise<void> => {
  let entries;
  try {
    entries = await readdir(parentDir, { withFileTypes: true });
  } catch {
    return;
  }

  await Promise.all(
    entries.map(async (entry) => {
      if (skipNames?.has(entry.name)) return;
      if (!entry.isDirectory() && !entry.isSymbolicLink()) return;
      await recordSkillFile(
        snapshot,
        join(parentDir, entry.name, 'skills', APX_SKILL_NAME, 'SKILL.md'),
        realProjectDir
      );
    })
  );
};

const snapshotProjectSkills = async (projectDir: string): Promise<Map<string, SkillFileStamp>> => {
  const realProjectDir = await realpath(projectDir);
  const snapshot = new Map<string, SkillFileStamp>();
  await Promise.all([
    snapshotNestedSkillDirs(snapshot, projectDir, realProjectDir, SKIP_SCAN_DIRS),
    snapshotNestedSkillDirs(snapshot, join(projectDir, EVE_SUBAGENTS_DIR), realProjectDir),
  ]);
  return snapshot;
};

const getWrittenSkillPaths = (before: Map<string, SkillFileStamp>, after: Map<string, SkillFileStamp>): string[] => {
  const written: string[] = [];
  for (const [path, stamp] of after) {
    const prev = before.get(path);
    if (
      prev?.dev !== stamp.dev ||
      prev.ino !== stamp.ino ||
      prev.ctimeMs !== stamp.ctimeMs ||
      prev.mtimeMs !== stamp.mtimeMs ||
      prev.size !== stamp.size
    ) {
      written.push(path);
    }
  }
  return written.sort();
};

const formatCompletedSkillWrites = async (
  projectDir: string,
  beforeSnapshot?: Map<string, SkillFileStamp>
): Promise<string> => {
  if (!beforeSnapshot) return '';
  let written: string[];
  try {
    const afterSnapshot = await snapshotProjectSkills(projectDir);
    written = getWrittenSkillPaths(beforeSnapshot, afterSnapshot);
  } catch {
    return '';
  }
  if (written.length === 0) return '';
  const displayPaths = written.map((filePath) => relative(projectDir, filePath) || filePath);
  const label = displayPaths.length === 1 ? 'skill file was' : 'skill files were';
  return ` Partially completed project ${label} written at: ${displayPaths.join(', ')}.`;
};

const rethrowWithPartialWrites = async (
  error: unknown,
  projectDir: string,
  beforeSnapshot?: Map<string, SkillFileStamp>
): Promise<never> => {
  const partialPart = await formatCompletedSkillWrites(projectDir, beforeSnapshot);
  if (partialPart && error instanceof SfError) {
    const marker = ` ${AGENTS_FILE_NAME} was not modified.`;
    const message = error.message.includes(marker)
      ? error.message.replace(marker, `${partialPart}${marker}`)
      : `${error.message}${partialPart}`;
    throw new SfError(message, error.name, error.actions, error.exitCode, error);
  }
  throw error;
};

const parseSkillsJsonOutput = (stdout: string): unknown[] | undefined => {
  try {
    const parsed: unknown = JSON.parse(stdout.trim());
    return Array.isArray(parsed) ? (parsed as unknown[]) : undefined;
  } catch {
    return undefined;
  }
};

const getSkillsEntryDetail = (entry: SkillsJsonEntry): string | undefined => {
  if (typeof entry.reason === 'string' && entry.reason.trim()) return entry.reason.trim();
  if (typeof entry.error === 'string' && entry.error.trim()) return entry.error.trim();
  return undefined;
};

const extractSkillsErrorDetail = (stdout: string): string | undefined => {
  const entries = parseSkillsJsonOutput(stdout);
  if (!entries) return undefined;
  const records = entries.filter(isRecord) as SkillsJsonEntry[];
  const apxEntry = records.find((item) => item.name === APX_SKILL_NAME);
  if (apxEntry) {
    const apxDetail = getSkillsEntryDetail(apxEntry);
    if (apxDetail) return apxDetail;
  }
  return records.map(getSkillsEntryDetail).find((detail): detail is string => Boolean(detail));
};

const verifyUnattendedSkillInstall = async (stdout: string, projectDir: string): Promise<void> => {
  const parsed = parseSkillsJsonOutput(stdout);
  if (!parsed) {
    throw new SfError(
      `Skill installation could not be verified (unexpected installer output). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  const entry = parsed.find((item): item is SkillsJsonEntry => isRecord(item) && item.name === APX_SKILL_NAME);
  if (!entry) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not reported as installed. ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (entry.status !== 'installed') {
    const detail =
      getSkillsEntryDetail(entry) ??
      (typeof entry.status === 'string' && entry.status ? entry.status : 'not installed');
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not installed (${detail}). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (entry.scope !== 'project' || !Array.isArray(entry.agents) || entry.agents.length === 0) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not installed into a project agent directory. ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (typeof entry.path !== 'string' || !entry.path) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" installation path could not be verified. ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  const installedSkillFile = join(entry.path, 'SKILL.md');
  const realProjectDir = await realpath(projectDir);
  let resolvedSkillFile: string | undefined;
  try {
    resolvedSkillFile = await realpath(installedSkillFile);
  } catch {
    resolvedSkillFile = undefined;
  }
  if (!resolvedSkillFile) {
    let resolvedEntryDir: string | undefined;
    try {
      resolvedEntryDir = await canonicalizePath(entry.path);
    } catch {
      resolvedEntryDir = undefined;
    }
    if (resolvedEntryDir && !isRealPathInside(realProjectDir, resolvedEntryDir)) {
      throw new SfError(
        `Skill "${APX_SKILL_NAME}" resolved outside the project directory (${resolvedEntryDir}). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
      );
    }
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not found at ${installedSkillFile}. ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (!isRealPathInside(realProjectDir, resolvedSkillFile)) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" resolved outside the project directory (${resolvedSkillFile}). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (!(await isRegularFile(resolvedSkillFile))) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not found at ${installedSkillFile}. ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
};

const readExistingGlobalSkillLock = async (env: NodeJS.ProcessEnv): Promise<Record<string, unknown>> => {
  const home = [env.HOME, env.USERPROFILE, homedir()].find((value) => Boolean(value)) ?? homedir();
  const lockPath = env.XDG_STATE_HOME
    ? join(env.XDG_STATE_HOME, 'skills', SKILL_LOCK_FILE)
    : join(home, '.agents', SKILL_LOCK_FILE);
  try {
    const parsed: unknown = JSON.parse(await readFile(lockPath, 'utf8'));
    if (isRecord(parsed)) return parsed;
  } catch {
    // Fall through to a minimal lock state when none exists or it cannot be read.
  }
  return { version: 3, skills: {}, dismissed: {} };
};

/**
 * `skills@1.12.2` offers a one-time global `find-skills` install prompt after interactive project
 * installs unless `findSkillsPrompt` is marked dismissed in `XDG_STATE_HOME/skills/.skill-lock.json`.
 * Seed a temporary state directory with that prompt dismissed so interactive setup stays scoped
 * to `apx` without mutating the user's global skill state.
 */
const prepareSkillsStateDir = async (
  baseEnv: NodeJS.ProcessEnv
): Promise<{ stateDir: string; cleanup: () => Promise<void> }> => {
  const stateDir = await mkdtemp(join(tmpdir(), 'apx-skills-state-'));
  try {
    const skillsStateDir = join(stateDir, 'skills');
    await mkdir(skillsStateDir, { recursive: true, mode: 0o700 });
    const existing = await readExistingGlobalSkillLock(baseEnv);
    const dismissed = isRecord(existing.dismissed) ? existing.dismissed : {};
    const lock = {
      ...existing,
      version: typeof existing.version === 'number' && existing.version >= 3 ? existing.version : 3,
      skills: isRecord(existing.skills) ? existing.skills : {},
      dismissed: { ...dismissed, [FIND_SKILLS_PROMPT_KEY]: true },
    };
    await writeFile(join(skillsStateDir, SKILL_LOCK_FILE), JSON.stringify(lock, null, 2), {
      encoding: 'utf8',
      mode: 0o600,
    });
    return {
      stateDir,
      cleanup: () => rm(stateDir, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(stateDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
};

const stripAnsi = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  value.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '');

const extractCategoryConflicts = (stderr: string | undefined): string[] => {
  if (!stderr) return [];
  const cleaned = stripAnsi(stderr);
  const conflicts: string[] = [];
  const patterns = [/conflicts with category:\s*([^\r\n]+)/g, /\[SKILLS_CATEGORY_DIR_CONFLICT\]\s*([^\r\n]+)/g];
  for (const pattern of patterns) {
    for (const match of cleaned.matchAll(pattern)) {
      const detail = match[1]?.trim();
      if (detail && !conflicts.includes(detail)) conflicts.push(detail);
    }
  }
  return conflicts;
};

const normalizeRelPath = (relPath: string): string => relPath.split(sep).join('/');

const isEveSubagentSkillRelPath = (relPath: string): boolean => {
  const normalized = normalizeRelPath(relPath);
  const prefix = `${normalizeRelPath(EVE_SUBAGENTS_DIR)}/`;
  const suffix = `/skills/${APX_SKILL_NAME}/SKILL.md`;
  return (
    normalized.startsWith(prefix) && normalized.endsWith(suffix) && normalized.length > prefix.length + suffix.length
  );
};

const isRootSatisfied = (rootName: string, checkEveSubagents: boolean, writtenRelPaths: Set<string>): boolean => {
  const direct = normalizeRelPath(join(rootName, 'skills', APX_SKILL_NAME, 'SKILL.md'));
  if (writtenRelPaths.has(direct)) return true;
  if (rootName === 'agent' && checkEveSubagents) {
    for (const relPath of writtenRelPaths) {
      if (isEveSubagentSkillRelPath(relPath)) return true;
    }
  }
  return false;
};

const findCategoryDirSkills = async (dirPath: string): Promise<string[]> => {
  let dirStat;
  try {
    dirStat = await lstat(dirPath);
  } catch {
    return [];
  }
  if (!dirStat.isDirectory()) return [];
  if (existsSync(join(dirPath, 'SKILL.md'))) return [];
  try {
    const entries = await readdir(dirPath);
    return entries.filter((name) => existsSync(join(dirPath, name, 'SKILL.md'))).sort();
  } catch {
    return [];
  }
};

type CategoryConflict = {
  relPath: string;
  nestedSkills: string[];
};

const findCategoryConflictsForRoots = async (
  projectDir: string,
  roots: string[],
  checkEveSubagents: boolean,
  writtenRelPaths: Set<string>
): Promise<CategoryConflict[]> => {
  const conflicts: CategoryConflict[] = [];
  const checkTarget = async (baseDir: string): Promise<void> => {
    const skillDir = join(baseDir, 'skills', APX_SKILL_NAME);
    const skillFileRel = normalizeRelPath(relative(projectDir, join(skillDir, 'SKILL.md')));
    if (writtenRelPaths.has(skillFileRel)) return;
    const nestedSkills = await findCategoryDirSkills(skillDir);
    if (nestedSkills.length > 0) {
      conflicts.push({
        relPath: normalizeRelPath(relative(projectDir, skillDir)),
        nestedSkills,
      });
    }
  };

  await Promise.all(roots.map((rootName) => checkTarget(join(projectDir, rootName))));

  if (checkEveSubagents) {
    const subagentEntries = await readDirEntriesSorted(join(projectDir, EVE_SUBAGENTS_DIR));
    await Promise.all(subagentEntries.map((name) => checkTarget(join(projectDir, EVE_SUBAGENTS_DIR, name))));
  }

  return conflicts.sort((a, b) => a.relPath.localeCompare(b.relPath));
};

const formatCategoryConflicts = (conflicts: CategoryConflict[]): string[] =>
  conflicts.map((conflict) => `${conflict.relPath} (contains nested skills: ${conflict.nestedSkills.join(', ')})`);

const assertExpectedRootsCompleted = async (options: {
  projectDir: string;
  expected: { roots: string[]; checkEveSubagents: boolean };
  writtenPaths: string[];
  writtenRelPaths: Set<string>;
  stderrConflicts: string[];
  yes: boolean;
}): Promise<void> => {
  const { projectDir, expected, writtenPaths, writtenRelPaths, stderrConflicts, yes } = options;
  const missingRoots = expected.roots.filter(
    (rootName) => !isRootSatisfied(rootName, expected.checkEveSubagents, writtenRelPaths)
  );
  const checkMissingEveSubagents = !yes && expected.checkEveSubagents && missingRoots.includes('agent');
  const diskConflicts = await findCategoryConflictsForRoots(
    projectDir,
    missingRoots,
    checkMissingEveSubagents,
    writtenRelPaths
  );

  if (missingRoots.length === 0 && stderrConflicts.length === 0 && diskConflicts.length === 0) return;

  if (writtenPaths.length === 0 && stderrConflicts.length === 0 && diskConflicts.length === 0) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not installed into ${projectDir} (installation may have been cancelled or excluded by skills configuration). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }

  const reasons: string[] = [];
  if (missingRoots.length > 0) {
    const missingFiles = missingRoots.map((rootName) => join(rootName, 'skills', APX_SKILL_NAME, 'SKILL.md'));
    reasons.push(`missing ${missingFiles.join(', ')}`);
  }
  const conflictDetails = stderrConflicts.length > 0 ? stderrConflicts : formatCategoryConflicts(diskConflicts);
  if (conflictDetails.length > 0) {
    reasons.push(`category conflict: ${conflictDetails.join('; ')}`);
  }
  throw new SfError(
    `Skill "${APX_SKILL_NAME}" was not installed for all selected destinations (${reasons.join(
      '; '
    )}). ${AGENTS_FILE_NAME} was not modified. Resolve the conflict or missing destination and retry \`sf apx agents install\` to complete setup.`
  );
};

const verifyDestinationCompletion = async (options: {
  projectDir: string;
  agent?: string;
  yes: boolean;
  stderr?: string;
  beforeSnapshot?: Map<string, SkillFileStamp>;
  env?: NodeJS.ProcessEnv;
}): Promise<void> => {
  const { projectDir, agent, yes, stderr, beforeSnapshot, env } = options;
  const afterSnapshot = await snapshotProjectSkills(projectDir);
  const writtenPaths = beforeSnapshot ? getWrittenSkillPaths(beforeSnapshot, afterSnapshot) : [];
  const writtenRelPaths = new Set(writtenPaths.map((filePath) => normalizeRelPath(relative(projectDir, filePath))));

  const realProjectDir = await realpath(projectDir);
  const configuredAgents =
    agent && agent !== '*' && isKnownAgentId(agent)
      ? undefined
      : await loadConfiguredAgents(projectDir, realProjectDir, env ?? process.env);

  const expected = getEffectiveExpectedRoots(agent, configuredAgents);
  const stderrConflicts = extractCategoryConflicts(stderr);

  if (expected) {
    await assertExpectedRootsCompleted({ projectDir, expected, writtenPaths, writtenRelPaths, stderrConflicts, yes });
    return;
  }

  if (stderrConflicts.length > 0) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not installed for all selected destinations (category conflict: ${stderrConflicts.join(
        '; '
      )}). ${AGENTS_FILE_NAME} was not modified. Resolve the conflict or pass \`--agent <id>\` to select non-conflicting agents, then retry \`sf apx agents install\` to complete setup.`
    );
  }

  if (yes) return;

  if (!beforeSnapshot || writtenPaths.length === 0) {
    throw new SfError(
      `Skill "${APX_SKILL_NAME}" was not installed into ${projectDir} (installation may have been cancelled or excluded by skills configuration). ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
};

const runSkillsProcess = async (
  invocation: NpxInvocation,
  cwd: string,
  captureStdout: boolean,
  jsonMode: boolean,
  spawnFn: SpawnLike,
  env?: NodeJS.ProcessEnv
): Promise<RunSkillsResult> =>
  new Promise<RunSkillsResult>((resolvePromise, rejectPromise) => {
    const pipeStdout = captureStdout || jsonMode;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    const child = spawnFn(invocation.command, invocation.args, {
      cwd,
      shell: false,
      stdio: pipeStdout ? ['inherit', 'pipe', 'pipe'] : ['inherit', 'inherit', 'pipe'],
      windowsVerbatimArguments: invocation.windowsVerbatimArguments,
      ...(env ? { env } : {}),
    });

    if (pipeStdout) {
      child.stdout?.on('data', (chunk: Buffer | string) => {
        if (captureStdout) {
          stdoutChunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        } else {
          process.stderr.write(chunk);
        }
      });
    }
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderrChunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      process.stderr.write(chunk);
    });

    child.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        rejectPromise(new SfError(MISSING_NPX_MESSAGE));
        return;
      }
      rejectPromise(
        new SfError(
          `Failed to start npx skills installer: ${error.message}. ${AGENTS_FILE_NAME} was not modified; retry \`sf apx agents install\`.`
        )
      );
    });

    child.once('close', (code, signal) => {
      resolvePromise({
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
      });
    });
  });

const ensureSkillSourceExists = async (skillSourceDir: string): Promise<void> => {
  const skillFile = join(skillSourceDir, 'SKILL.md');
  try {
    const fileStat = await stat(skillFile);
    if (!fileStat.isFile()) {
      throw new SfError(`Bundled skill file is not a regular file: ${skillFile}`);
    }
  } catch (error) {
    if (isEnoent(error)) {
      throw new SfError(`Bundled apx skill was not found at ${skillFile}. Reinstall @syntax-syllogism/apx and retry.`);
    }
    throw error;
  }
};

const assertSkillsSucceeded = async (
  outcome: RunSkillsResult,
  yes: boolean,
  projectDir: string,
  agent?: string,
  beforeSnapshot?: Map<string, SkillFileStamp>,
  env?: NodeJS.ProcessEnv
): Promise<void> => {
  if (outcome.signal || outcome.code === 130) {
    const reason = outcome.signal ? `signal ${outcome.signal}` : 'exit code 130';
    const partialPart = await formatCompletedSkillWrites(projectDir, beforeSnapshot);
    throw new SfError(
      `Skill installation was cancelled (${reason}).${partialPart} ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (outcome.code !== 0) {
    const detail = yes ? extractSkillsErrorDetail(outcome.stdout) : undefined;
    const detailPart = detail ? ` (${detail})` : '';
    const partialPart = await formatCompletedSkillWrites(projectDir, beforeSnapshot);
    throw new SfError(
      `Skill installation failed with exit code ${
        outcome.code ?? 'unknown'
      }${detailPart}.${partialPart} ${AGENTS_FILE_NAME} was not modified. Retry \`sf apx agents install\` to complete setup.`
    );
  }
  if (yes) {
    try {
      await verifyUnattendedSkillInstall(outcome.stdout, projectDir);
      await verifyDestinationCompletion({
        projectDir,
        agent,
        yes,
        stderr: outcome.stderr,
        beforeSnapshot,
        env,
      });
    } catch (error) {
      await rethrowWithPartialWrites(error, projectDir, beforeSnapshot);
    }
    return;
  }
  try {
    await assertProjectSkillDirsContained(projectDir, agent, env, yes);
    await verifyDestinationCompletion({
      projectDir,
      agent,
      yes,
      stderr: outcome.stderr,
      beforeSnapshot,
      env,
    });
  } catch (error) {
    await rethrowWithPartialWrites(error, projectDir, beforeSnapshot);
  }
};

export const installAgentGuidance = async (
  options: InstallAgentGuidanceOptions,
  deps: InstallAgentGuidanceDeps = {}
): Promise<AgentsInstallResult> => {
  const projectDir = resolve(options.projectDir);
  const agentsPath = join(projectDir, AGENTS_FILE_NAME);
  const agent = options.agent !== undefined ? validateAgentId(options.agent) : undefined;
  const skillSourceDir = resolve(options.skillSourceDir ?? resolveSkillSourceDir());

  await ensureSkillSourceExists(skillSourceDir);

  // Read and validate AGENTS.md before starting the skills installer.
  const initialSnapshot = await readAgentsFile(agentsPath);
  mergeAgentsContent(initialSnapshot);

  const baseEnv = deps.env ?? process.env;

  // Refuse symlinked skill directories that resolve outside the project before spawning.
  await assertProjectSkillDirsContained(projectDir, agent, baseEnv, options.yes);

  const args = buildSkillsArgs({ skillSourceDir, agent, yes: options.yes });
  const invocation = resolveNpxInvocation(args, deps.platform, deps.env);
  const spawnFn = deps.spawn ?? spawn;
  const beforeSnapshot = await snapshotProjectSkills(projectDir);
  const stateDirHandle = options.yes ? undefined : await prepareSkillsStateDir(baseEnv);
  const childEnv = stateDirHandle ? { ...baseEnv, XDG_STATE_HOME: stateDirHandle.stateDir } : deps.env;

  let outcome: RunSkillsResult;
  try {
    outcome = await runSkillsProcess(invocation, projectDir, options.yes, Boolean(options.json), spawnFn, childEnv);
  } finally {
    await stateDirHandle?.cleanup();
  }

  await assertSkillsSucceeded(outcome, options.yes, projectDir, agent, beforeSnapshot, baseEnv);

  await deps.onSkillsSuccess?.();

  // Re-read AGENTS.md so edits made while `npx skills` ran are preserved.
  const writeAtomic = deps.writeAtomic ?? writeFileAtomic;
  let finalAction: AgentsAction;
  try {
    const freshSnapshot = await readAgentsFile(agentsPath);
    const merged = mergeAgentsContent(freshSnapshot);
    finalAction = merged.action;
    if (merged.action !== 'unchanged') {
      await writeAtomic(freshSnapshot.writePath, merged.content, freshSnapshot.mode);
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new SfError(
      `The ${APX_SKILL_NAME} skill was installed, but updating ${AGENTS_FILE_NAME} failed: ${detail} Re-run \`sf apx agents install\` to finish updating ${AGENTS_FILE_NAME} without duplicating the block or skill.`
    );
  }

  return {
    projectDir,
    agentsPath,
    agentsAction: finalAction,
    skillName: APX_SKILL_NAME,
    skillSourceDir,
    skillsCliVersion: SKILLS_CLI_VERSION,
    skillsInstalled: true,
    ...(agent ? { agent } : {}),
    yes: options.yes,
  };
};
