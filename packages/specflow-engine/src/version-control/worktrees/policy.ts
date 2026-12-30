import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { GitCapabilityError } from '../../git/errors';
import { validateBaseRef, validateBranchName } from '../git/refs';
import { BRANCH_PATTERN_MAX_ENTRIES, branchPatternProblem } from '../commits/branch-patterns';
import {
  mergeHostingSettings,
  parseHostingSettings,
  type GitHostingSettings,
} from '../hosting/settings';
import {
  BUILD_OUTPUT_MAX_ENTRIES,
  DEFAULT_BUILD_OUTPUT,
  isBuildOutputPattern,
} from './build-output';

export { validateBaseRef, validateBranchName, normalizeBaseRef } from '../git/refs';

/**
 * Branches on which the Engine commits its own file changes. Committed Project Home configuration
 * only (`git.commits`); both lists are glob patterns on the short branch name and inert unless
 * `git.enabled`.
 */
export interface GitCommitsPolicy {
  readonly protectedBranches: readonly string[];
  readonly allowedBranches?: readonly string[];
  /** `git.commits.auto` exactly as configured; a capability that is absent here is not configured. */
  readonly auto?: AutoCommitSettings;
}

/**
 * Engine capabilities that have a manual commit over their ledger scope and an automatic-commit
 * setting of their own (ADR 0018). Extensible: a capability (later tasks, definitions, ...) is added by
 * the change that introduces it. The automatic setting is configuration only (never a per-request
 * option) and defaults to off.
 */
export const COMMIT_CAPABILITIES = ['documents'] as const;
export type CommitCapability = (typeof COMMIT_CAPABILITIES)[number];

/** `git.commits.auto.<capability>` values; a missing key means "not configured here" (the default is `false`: nothing is committed automatically unless the configuration enables it). */
export type AutoCommitSettings = Readonly<Partial<Record<CommitCapability, boolean>>>;

/** Where the effective value of `git.commits.auto.<capability>` comes from. */
export type AutoCommitSource = 'project' | 'local' | 'default';

export interface EffectiveAutoCommit {
  readonly auto: boolean;
  readonly source: AutoCommitSource;
}

/** How a finished Specification gets into the project's integration branch: a rule of the team. */
export const GIT_INTEGRATIONS = ['pull-request', 'local'] as const;
export type GitIntegration = (typeof GIT_INTEGRATIONS)[number];

/** What a project does that sets no `git.integration`: it uses pull requests if it has a remote. */
export const defaultIntegration = (hasRemote: boolean): GitIntegration =>
  hasRemote ? 'pull-request' : 'local';

/** Project Home is the only authority for operational Git policy. */
export interface GitWorktreePolicy {
  /** `git.enabled`; `false` also when the project configuration has no `git:` block at all. */
  readonly enabled: boolean;
  readonly branchPattern: string;
  /** `git.worktrees.baseRef`; absent when no file sets it (`defaultBaseRef` decides then). */
  readonly baseRef?: string;
  /** `git.worktrees.buildOutput`: ignored files a Close deletes with the worktree without asking. */
  readonly buildOutput: readonly string[];
  /** Independently configured destination for existing-worktree integration. */
  readonly integrationTargetBranch?: string;
  /** `git.integration`, committed only; absent when not set ({@link defaultIntegration} decides). */
  readonly integration?: GitIntegration;
  /** Nothing is protected by default (`protectedBranches: []`, no allow-list). */
  readonly commits: GitCommitsPolicy;
  /**
   * Workstation-local `git.worktreesRoot` exactly as configured (relative values are resolved
   * against the repository). Absent = the `<repo>-worktrees` default. Never committed.
   */
  readonly worktreesRoot?: string;
  /**
   * Workstation-local `git.commits.auto` exactly as configured. It wins over the committed value; it is
   * the only local `git.commits` key and never loosens a safety control.
   */
  readonly localAutoCommit?: AutoCommitSettings;
  /** `git.hosting`, the local file over the project's; absent when neither sets it. */
  readonly hosting?: GitHostingSettings;
}

/** The effective `git.commits.auto.<capability>`: local, else committed, else `false` (ADR 0018 decisions 1 and 2, default off). */
export function effectiveAutoCommit(
  policy: GitWorktreePolicy,
  capability: CommitCapability,
): EffectiveAutoCommit {
  const local = policy.localAutoCommit?.[capability];
  if (local !== undefined) {
    return { auto: local, source: 'local' };
  }

  const project = policy.commits.auto?.[capability];
  if (project !== undefined) {
    return { auto: project, source: 'project' };
  }

  return { auto: false, source: 'default' };
}

/** The Specification key is part of the branch name (`feature/nevo-12-login`). */
export const DEFAULT_BRANCH_PATTERN = 'feature/{key}-{slug}';

const SUPPORTED_TEMPLATE_FIELDS = ['slug', 'shortId', 'key'] as const;

/** Pure parser. Call with Project Home config, never the linked checkout config. */
export function parseGitWorktreePolicy(
  projectConfig: unknown,
  localConfig?: unknown,
): GitWorktreePolicy {
  if (!isRecord(projectConfig)) {
    throw invalid('Project configuration must be an object.');
  }

  const localGit = parseLocalGit(localConfig);

  const value = projectConfig.git;
  const hosting = mergeHostingSettings(
    parseHostingSettings(isRecord(value) ? value.hosting : undefined, 'project'),
    localGit.hosting,
  );
  if (value === undefined) {
    return {
      enabled: localGit.enabled ?? false,
      branchPattern: localGit.branchPattern ?? DEFAULT_BRANCH_PATTERN,
      buildOutput: localGit.buildOutput ?? DEFAULT_BUILD_OUTPUT,
      ...(localGit.baseRef !== undefined ? { baseRef: localGit.baseRef } : {}),
      ...(localGit.integrationTargetBranch !== undefined
        ? { integrationTargetBranch: localGit.integrationTargetBranch }
        : {}),
      commits: { protectedBranches: [] },
      ...(localGit.worktreesRoot !== undefined ? { worktreesRoot: localGit.worktreesRoot } : {}),
      ...(localGit.auto !== undefined ? { localAutoCommit: localGit.auto } : {}),
      ...(hosting !== undefined ? { hosting } : {}),
    };
  }

  if (!isRecord(value) || typeof value.enabled !== 'boolean') {
    throw invalid('Project git.enabled must be a boolean.');
  }

  if (
    Object.keys(value).some(
      (key) =>
        key !== 'enabled' &&
        key !== 'worktrees' &&
        key !== 'integrationTargetBranch' &&
        key !== 'integration' &&
        key !== 'commits' &&
        key !== 'hosting',
    )
  ) {
    throw invalid('Unsupported Git policy key.');
  }

  const worktrees = value.worktrees;
  if (worktrees !== undefined && !isRecord(worktrees)) {
    throw invalid('git.worktrees must be an object.');
  }

  assertWorktreeKeys(worktrees);

  const branchPattern =
    localGit.branchPattern ?? worktrees?.branchPattern ?? DEFAULT_BRANCH_PATTERN;
  const baseRef = localGit.baseRef ?? worktrees?.baseRef;
  const projectBuildOutput = parseBuildOutput(worktrees?.buildOutput);
  if (typeof branchPattern !== 'string' || (baseRef !== undefined && typeof baseRef !== 'string')) {
    throw invalid('Git worktree policy values must be strings.');
  }

  validateBranchPattern(branchPattern);
  if (baseRef !== undefined) {
    validateBaseRef(baseRef);
  }

  const projectTarget = value.integrationTargetBranch;
  if (projectTarget !== undefined) {
    if (typeof projectTarget !== 'string') {
      throw invalid('git.integrationTargetBranch must be a local branch.');
    }

    validateBranchName(projectTarget);
    if (projectTarget === 'HEAD') {
      throw invalid('Integration target must be a named local branch.');
    }
  }

  const target = localGit.integrationTargetBranch ?? projectTarget;
  const integration = parseIntegration(value.integration);

  return {
    enabled: localGit.enabled ?? value.enabled,
    branchPattern,
    buildOutput: localGit.buildOutput ?? projectBuildOutput ?? DEFAULT_BUILD_OUTPUT,
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(target !== undefined ? { integrationTargetBranch: target } : {}),
    ...(integration !== undefined ? { integration } : {}),
    commits: parseCommitsPolicy(value.commits),
    ...(localGit.worktreesRoot !== undefined ? { worktreesRoot: localGit.worktreesRoot } : {}),
    ...(localGit.auto !== undefined ? { localAutoCommit: localGit.auto } : {}),
    ...(hosting !== undefined ? { hosting } : {}),
  };
}

function parseIntegration(value: unknown): GitIntegration | undefined {
  const integration = GIT_INTEGRATIONS.find((entry) => entry === value);
  if (value !== undefined && integration === undefined) {
    throw invalid(`git.integration must be one of: ${GIT_INTEGRATIONS.join(', ')}.`);
  }

  return integration;
}

const WORKTREE_KEYS: readonly string[] = ['branchPattern', 'baseRef', 'buildOutput'];

function assertWorktreeKeys(worktrees: Record<string, unknown> | undefined): void {
  if (Object.keys(worktrees ?? {}).some((key) => !WORKTREE_KEYS.includes(key))) {
    throw invalid('Unsupported git.worktrees policy key.');
  }
}

function parseBuildOutput(value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (
    !Array.isArray(value) ||
    value.length > BUILD_OUTPUT_MAX_ENTRIES ||
    !value.every(isBuildOutputPattern)
  ) {
    throw invalid(
      'git.worktrees.buildOutput must be a list of file or folder names; * and ? are allowed, a path and a name of only wildcards and dots are not.',
    );
  }

  return value;
}

/**
 * `git.commits` is validated even while Git is disabled (a typo is found early) but is then inert.
 * This is the ONE validator of the commit policy: the policy reader and `init` both use it, so a
 * policy that `init` writes can never later yield `GIT_POLICY_INVALID`.
 */
export function parseCommitsPolicy(value: unknown): GitCommitsPolicy {
  if (value === undefined) {
    return { protectedBranches: [] };
  }

  if (!isRecord(value)) {
    throw invalid('git.commits must be an object.');
  }

  if (
    Object.keys(value).some(
      (key) => key !== 'protectedBranches' && key !== 'allowedBranches' && key !== 'auto',
    )
  ) {
    throw invalid('Unsupported git.commits policy key.');
  }

  const auto = parseAutoCommit('git.commits.auto', value.auto);
  const protectedBranches = parsePatternList(
    'git.commits.protectedBranches',
    value.protectedBranches,
  );
  const allowed =
    value.allowedBranches === undefined
      ? undefined
      : parsePatternList('git.commits.allowedBranches', value.allowedBranches);
  if (allowed?.some((pattern) => protectedBranches.includes(pattern))) {
    throw invalid('A branch pattern cannot be both protected and allowed.');
  }

  return {
    protectedBranches,
    ...(allowed !== undefined && allowed.length > 0 ? { allowedBranches: allowed } : {}),
    ...(auto !== undefined ? { auto } : {}),
  };
}

/** `git.commits.auto`: a closed set of capability keys with boolean values (committed and local alike). */
function parseAutoCommit(label: string, value: unknown): AutoCommitSettings | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!isRecord(value)) {
    throw invalid(label + ' must be an object.');
  }

  const settings: Partial<Record<CommitCapability, boolean>> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!(COMMIT_CAPABILITIES as readonly string[]).includes(key)) {
      throw invalid(label + ' has an unknown capability.');
    }

    if (typeof entry !== 'boolean') {
      throw invalid(label + '.' + key + ' must be a boolean.');
    }

    settings[key as CommitCapability] = entry;
  }

  return settings;
}

function parsePatternList(label: string, value: unknown): readonly string[] {
  if (value === undefined) {
    return [];
  }

  if (!Array.isArray(value)) {
    throw invalid(label + ' must be a list of branch patterns.');
  }

  if (value.length > BRANCH_PATTERN_MAX_ENTRIES) {
    throw invalid(label + ' has too many entries.');
  }

  const patterns: string[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'string') {
      throw invalid(label + ' entries must be strings.');
    }

    const pattern = entry.trim();
    if (branchPatternProblem(pattern) !== undefined) {
      throw invalid(label + ' contains an invalid branch pattern.');
    }

    // A literal (wildcard-free) entry names one branch and must be a valid branch name.
    if (!/[*?[]/u.test(pattern)) {
      validateBranchName(pattern);
    }

    if (patterns.includes(pattern)) {
      throw invalid(label + ' contains a duplicate pattern.');
    }

    patterns.push(pattern);
  }

  return patterns;
}

/**
 * Workstation-local Git overrides and settings. `git.integration`, `git.commits.protectedBranches`
 * and `git.commits.allowedBranches` remain committed project policy and are rejected here.
 */
function parseLocalGit(localConfig: unknown): {
  readonly enabled?: boolean;
  readonly branchPattern?: string;
  readonly baseRef?: string;
  readonly buildOutput?: readonly string[];
  readonly integrationTargetBranch?: string;
  readonly worktreesRoot?: string;
  readonly auto?: AutoCommitSettings;
  readonly hosting: GitHostingSettings;
} {
  if (!isRecord(localConfig) || localConfig.git === undefined) {
    return { hosting: {} };
  }

  const local = localConfig.git;
  if (isRecord(local) && local.integration !== undefined) {
    throw invalid('git.integration can be set only in the project configuration.');
  }

  if (
    !isRecord(local) ||
    Object.keys(local).some(
      (key) =>
        key !== 'enabled' &&
        key !== 'worktrees' &&
        key !== 'integrationTargetBranch' &&
        key !== 'worktreesRoot' &&
        key !== 'commits' &&
        key !== 'hosting',
    )
  ) {
    throw invalid('Unsupported workstation-local Git configuration key.');
  }

  let enabled: boolean | undefined;
  if (local.enabled !== undefined) {
    if (typeof local.enabled !== 'boolean') {
      throw invalid('Local git.enabled must be a boolean.');
    }

    enabled = local.enabled;
  }

  let branchPattern: string | undefined;
  let baseRef: string | undefined;
  let buildOutput: readonly string[] | undefined;
  if (local.worktrees !== undefined) {
    if (!isRecord(local.worktrees)) {
      throw invalid('git.worktrees must be an object.');
    }

    assertWorktreeKeys(local.worktrees);
    buildOutput = parseBuildOutput(local.worktrees.buildOutput);

    if (local.worktrees.branchPattern !== undefined) {
      if (typeof local.worktrees.branchPattern !== 'string') {
        throw invalid('Git worktree policy values must be strings.');
      }

      validateBranchPattern(local.worktrees.branchPattern);
      branchPattern = local.worktrees.branchPattern;
    }

    if (local.worktrees.baseRef !== undefined) {
      if (typeof local.worktrees.baseRef !== 'string') {
        throw invalid('Git worktree policy values must be strings.');
      }

      validateBaseRef(local.worktrees.baseRef);
      baseRef = local.worktrees.baseRef;
    }
  }

  let integrationTargetBranch: string | undefined;
  if (local.integrationTargetBranch !== undefined) {
    if (typeof local.integrationTargetBranch !== 'string') {
      throw invalid('git.integrationTargetBranch must be a local branch.');
    }

    validateBranchName(local.integrationTargetBranch);
    if (local.integrationTargetBranch === 'HEAD') {
      throw invalid('Integration target must be a named local branch.');
    }

    integrationTargetBranch = local.integrationTargetBranch;
  }

  let auto: AutoCommitSettings | undefined;
  if (local.commits !== undefined) {
    if (!isRecord(local.commits) || Object.keys(local.commits).some((key) => key !== 'auto')) {
      throw invalid('Only git.commits.auto can be set in workstation-local configuration.');
    }

    auto = parseAutoCommit('git.commits.auto', local.commits.auto);
  }

  const value = local.worktreesRoot;
  if (value !== undefined) {
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.length > 1000 ||
      value.includes('\u0000')
    ) {
      throw invalid('git.worktreesRoot must be a non-empty path.');
    }
  }

  return {
    ...(enabled !== undefined ? { enabled } : {}),
    ...(branchPattern !== undefined ? { branchPattern } : {}),
    ...(baseRef !== undefined ? { baseRef } : {}),
    ...(buildOutput !== undefined ? { buildOutput } : {}),
    ...(integrationTargetBranch !== undefined ? { integrationTargetBranch } : {}),
    ...(value !== undefined ? { worktreesRoot: value } : {}),
    ...(auto !== undefined ? { auto } : {}),
    hosting: parseHostingSettings(local.hosting, 'local'),
  };
}

/**
 * Absolute folder that receives managed worktrees. The default sits next to the repository;
 * a configured value may be relative (to the repository) or absolute but never inside the
 * working tree or the Git directory.
 */
export function resolveWorktreesRoot(
  home: string,
  gitCommonDir: string,
  configured: string | undefined,
): string {
  const root =
    configured === undefined
      ? join(dirname(home), basename(home) + '-worktrees')
      : resolve(home, configured);
  assertWorktreeTargetOutsideRepository(home, gitCommonDir, root, 'git.worktreesRoot');

  return root;
}

/** Also used for persisted journal targets, so it never consults the current configuration. */
export function assertWorktreeTargetOutsideRepository(
  home: string,
  gitCommonDir: string,
  target: string,
  label = 'Worktree target',
): void {
  if (isInsideOrSame(home, target) || isInsideOrSame(gitCommonDir, target)) {
    throw invalid(label + ' must be outside the repository working tree and the .git directory.');
  }
}

function isInsideOrSame(parent: string, child: string): boolean {
  const fold = (value: string) =>
    process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
  const rel = relative(fold(parent), fold(child));

  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/**
 * Placeholders: {slug}, {shortId} and {key} (the Specification key, `nevo-12`), each at most once; at
 * least one token is required.
 */
export function validateBranchPattern(pattern: string): void {
  if (!pattern || pattern.length > 200) {
    throw invalid('Invalid Git worktree branch pattern.');
  }

  const tokens = [...pattern.matchAll(/\{([^{}]*)\}/gu)].map((match) => match[1]);
  if (
    tokens.some((token) => !SUPPORTED_TEMPLATE_FIELDS.some((field) => field === token)) ||
    tokens.length === 0 ||
    tokens.filter((token) => token === 'shortId').length > 1 ||
    tokens.filter((token) => token === 'slug').length > 1 ||
    tokens.filter((token) => token === 'key').length > 1
  ) {
    throw invalid(
      'Branch pattern supports at most one {slug}, one {shortId} and one {key}, and needs at least one.',
    );
  }

  // Detect unmatched braces and hidden template expressions.
  const withoutTokens = pattern.replace(/\{(?:slug|shortId|key)\}/gu, '');
  if (/[{}]/u.test(withoutTokens)) {
    throw invalid('Malformed Git branch template.');
  }

  validateBranchName(expandBranchPattern(pattern, 'example', '12345678', 'nevo-1'));
}

/** The pattern with its placeholders replaced. */
export function expandBranchPattern(
  pattern: string,
  slug: string,
  shortId: string,
  key: string,
): string {
  return pattern
    .replaceAll('{slug}', slug)
    .replaceAll('{shortId}', shortId)
    .replaceAll('{key}', key);
}

const PLACEHOLDER_SOURCES: Readonly<Record<string, string>> = {
  slug: '[a-z0-9][a-z0-9-]*',
  shortId: '[a-fA-F0-9]{8}',
  key: '[a-z][a-z0-9]*-[1-9][0-9]*',
};

/**
 * True when `branch` is a name the (valid) branch pattern can expand to: each placeholder stands for
 * the tokens {@link resolveWorktreeBranch} accepts, everything else is literal.
 */
export function matchesWorktreeBranchPattern(pattern: string, branch: string): boolean {
  const source = pattern
    .split(/(\{(?:slug|shortId|key)\})/u)
    .map((part) => {
      const placeholder = /^\{(slug|shortId|key)\}$/u.exec(part)?.[1];

      return placeholder
        ? PLACEHOLDER_SOURCES[placeholder]
        : part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    })
    .join('');

  return new RegExp('^' + source + '$', 'u').test(branch);
}

export function resolveWorktreeBranch(
  policy: GitWorktreePolicy,
  slug: string,
  shortId: string,
  override?: string,
  key?: string,
): string {
  if (
    !/^[a-z0-9][a-z0-9-]*$/u.test(slug) ||
    !/^[a-f0-9]{8}$/iu.test(shortId) ||
    (key !== undefined && !/^[a-z][a-z0-9]*-[1-9][0-9]*$/u.test(key))
  ) {
    throw invalid('Invalid worktree naming token.');
  }

  if (override === undefined && key === undefined && policy.branchPattern.includes('{key}')) {
    throw invalid('The branch pattern names {key}, but the Specification has none.');
  }

  const branch = override ?? expandBranchPattern(policy.branchPattern, slug, shortId, key ?? '');
  validateBranchName(branch);

  return branch;
}

function invalid(message: string): GitCapabilityError {
  return new GitCapabilityError('GIT_POLICY_INVALID', message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
