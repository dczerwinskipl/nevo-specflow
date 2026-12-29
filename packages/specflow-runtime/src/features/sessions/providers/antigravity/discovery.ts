import type { ProviderDescriptor } from '@nevo/specflow-contracts/sessions';
import type { Invocation } from '../driver';
import { SessionError } from '../../errors';

export const antigravityModes = [
  { modeId: 'accept-edits', nativeMode: 'accept-edits', title: 'Agent', mode: 'workspace-write' },
  {
    modeId: 'unrestricted',
    nativeMode: 'accept-edits',
    title: 'Unrestricted (local host)',
    mode: 'unrestricted',
  },
  // Not read-only: a command the owner approves can still write.
  { modeId: 'plan', nativeMode: 'plan', title: 'Plan (workspace write)', mode: 'workspace-write' },
] as const;

export function antigravityMode(selection: Invocation['selection']) {
  const id =
    selection.providerModeId ??
    (selection.mode === 'unrestricted' ? 'unrestricted' : 'accept-edits');
  const mode = antigravityModes.find((candidate) => candidate.modeId === id);
  if (selection.mode !== mode?.mode) {
    throw new SessionError(
      'CAPABILITY_UNSUPPORTED',
      'Select a native Antigravity mode with managed workspace execution authority.',
    );
  }

  return mode;
}

/**
 * What makes the agent plan. The CLI's `--mode plan` has two halves. Its instruction is the text of the
 * `/plan` command and needs slash command expansion. With expansion a `/name` in the user's text adds a
 * skill or command of the CLI, and a text that starts with `/` gets no plan at all, so expansion stays
 * off and this note takes its place. The other half stays active: the CLI asks before each file change
 * that no permission rule allows, which refuses it here.
 * The note is an instruction, not a limit. The limits of Plan are the hook, which refuses file changes
 * and asks the owner about every command that is not a read of the product CLI, and the agent broker,
 * which refuses the finish of a step.
 */
const PLAN_NOTE =
  'Note from SpecFlow, not from the owner: this Turn is in Plan mode. Do not carry out the message below. Read what you need, then answer with a plan the owner can accept: what to change and in which files, how to check it, and what is still open. If the message asks for no change, just answer it. Write the whole plan in your answer. Create, change or delete no files, and run no command that does. If the message is the brief of a workflow step, do not finish the step: SpecFlow refuses that in Plan mode. This note is for this Turn only.\n\nThe message of this Turn:\n\n';

/** The text sent to the agent for the user's message; only Plan adds to it. */
export function antigravityMessage(selection: Invocation['selection'], message: string) {
  return antigravityMode(selection).modeId === 'plan' ? PLAN_NOTE + message : message;
}

export function antigravityArguments(
  selection: Invocation['selection'],
  context?: Invocation['providerContext'],
) {
  const mode = antigravityMode(selection);
  const args = [
    '--input-format',
    'stream-json',
    '--output-format',
    'stream-json',
    // A `/name` in a message or a brief never starts a skill or command of the CLI.
    '--disable-slash-commands',
    '--mode',
    mode.nativeMode,
    ...(mode.mode === 'unrestricted' ? ['--dangerously-skip-permissions'] : []),
  ];
  if (context?.resume) {
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(context.nativeSessionId)) {
      throw new SessionError('SESSION_INPUT_INVALID', 'Invalid native Antigravity context.');
    }

    args.push('--conversation', context.nativeSessionId);
  }

  if (selection.modelId) {
    args.push('--model', selection.modelId);
  }

  if (selection.effort) {
    args.push('--effort', selection.effort);
  }

  return args;
}

/** Native `agy models` is a bounded CLI catalogue, never an inference prompt.
 * Do not accept arbitrary log lines as model identifiers or infer effort levels
 * from an opaque model slug. Effort discovery needs its own native evidence. */
export function antigravityModels(output: string): ProviderDescriptor['models'] {
  if (Buffer.byteLength(output) > 128 * 1024) {
    throw new SessionError(
      'PROVIDER_CATALOGUE_UNAVAILABLE',
      'Antigravity model catalogue is too large.',
    );
  }

  const models: ProviderDescriptor['models'] = [];
  const identifiers = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('Fetching ')) {
      continue;
    }

    const row = /^([A-Za-z0-9][A-Za-z0-9_.:/-]{0,255})(?:\t+| {2,})(.+)$/.exec(trimmed);
    if (!row || Buffer.byteLength(row[2]!) > 512 || identifiers.has(row[1]!)) {
      throw new SessionError(
        'PROVIDER_CATALOGUE_UNAVAILABLE',
        'Invalid Antigravity model catalogue.',
      );
    }

    identifiers.add(row[1]!);
    models.push({ modelId: row[1]!, title: row[2]!.trim(), efforts: [] });
    if (models.length > 100) {
      throw new SessionError(
        'PROVIDER_CATALOGUE_UNAVAILABLE',
        'Antigravity model catalogue is too large.',
      );
    }
  }

  if (!models.length) {
    throw new SessionError('PROVIDER_CATALOGUE_UNAVAILABLE', 'Antigravity returned no models.');
  }

  return models;
}
