import { designatedBaseRef, localBranchRef, refDisplayName } from '@nevo/specflow-contracts/specs';
import type { DefaultBaseConfig } from '@nevo/specflow-contracts/specs';
import { message, type Message } from '../../../../../i18n/message';
import type { CreateOptionsView } from './createOptionsView';
import type { WorkspaceChoice } from './workspaceChoice';

/** The listed branch designated by the configured default, if it has one. */
export function configuredBaseValue(options: CreateOptionsView): string {
  const branch = options.workspaces.find(
    (w) => w.workspaceId === options.primaryWorkspaceId,
  )?.branch;
  const ref =
    options.defaultBaseRef === 'HEAD'
      ? branch && localBranchRef(branch)
      : designatedBaseRef(options.defaultBaseRef);

  return ref && options.baseRefs.some((item) => item.ref === ref) ? ref : '';
}

/** A usable configured source wins; otherwise prefer the integration branch, then a local branch. */
export function preferredBaseRef(options: CreateOptionsView): string {
  if (options.defaultBaseConfig?.status !== 'unusable') {
    return options.defaultBaseRef;
  }

  const usable = options.baseRefs.filter((item) => item.projectConfig.status === 'usable');

  return (
    usable.find((item) => item.ref === localBranchRef(options.integrationTargetBranch ?? ''))
      ?.ref ??
    usable[0]?.ref ??
    options.defaultBaseRef
  );
}

/** A valid configured tag or commit remains usable even when no listed branch is. */
export function noUsableBaseConfig(options: CreateOptionsView): boolean {
  return (
    options.defaultBaseConfig?.status === 'unusable' &&
    !options.baseRefs.some((item) => item.projectConfig.status === 'usable')
  );
}

export function effectiveBaseRef(choice: WorkspaceChoice, options: CreateOptionsView): string {
  return choice.base.on ? choice.base.ref : preferredBaseRef(options);
}

/** Omission follows the configured policy, so an automatically preferred alternative is explicit. */
export function baseRefOverride(
  choice: WorkspaceChoice,
  options: CreateOptionsView,
): string | undefined {
  const ref = effectiveBaseRef(choice, options);

  return ref && ref !== options.defaultBaseRef && ref !== configuredBaseValue(options)
    ? ref
    : undefined;
}

/** The base a new workspace starts from, as the form names it (`origin/main`, `develop`). */
export function effectiveBaseName(choice: WorkspaceChoice, options: CreateOptionsView): string {
  const ref = effectiveBaseRef(choice, options);

  return refDisplayName((ref === 'HEAD' && configuredBaseValue(options)) || ref);
}

/** Why `choice` cannot start where it says; a branch without settings is named, with what to do. */
export function baseConfigMessage(
  choice: WorkspaceChoice,
  options: CreateOptionsView,
): Message | undefined {
  const config = selectedBaseConfig(choice, options);
  if (config?.status !== 'unusable') {
    return undefined;
  }

  if (config.reason !== 'missing') {
    return message(`create.workspace.baseConfig.${config.reason}`);
  }

  return message(
    effectiveBaseRef(choice, options).startsWith('refs/remotes/')
      ? 'create.workspace.baseConfig.missingOnRemote'
      : 'create.workspace.baseConfig.missing',
    { base: effectiveBaseName(choice, options) },
  );
}

export function selectedBaseConfig(
  choice: WorkspaceChoice,
  options: CreateOptionsView,
): DefaultBaseConfig | undefined {
  const ref = effectiveBaseRef(choice, options);
  if (ref === options.defaultBaseRef || ref === configuredBaseValue(options)) {
    return options.defaultBaseConfig;
  }

  return options.baseRefs.find((item) => item.ref === ref)?.projectConfig;
}
