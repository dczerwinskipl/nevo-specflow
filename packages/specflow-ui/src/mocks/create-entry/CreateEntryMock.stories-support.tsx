import { useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon, SegmentedControl, Typography, choiceSurfaceClassName, cn } from '@nevo/ui';
import { ChoiceTile, ChoiceTileGroup } from '../../shared/controls/ChoiceTile';
import { SessionProviderIcon } from '../../features/sessions/shared/SessionProviderIcon';
import { CreateShell } from '../../features/specs/creation/CreateShell';
import { CreateProjectForm } from '../../features/specs/creation/form/CreateProjectForm';
import type { CreateFormDraft } from '../../features/specs/creation/operation/createOperationStorage';
import {
  projectEntryPoints,
  type CreateEntryPointId,
} from '../../features/specs/creation/start/entryPoints';
import { useCreateAgents } from '../../features/specs/creation/start/useCreateAgents';
import { agentCanStart } from '../../features/sessions';
import { useMessage } from '../../i18n/message';

/*
 * PROTOTYPE ONLY. Three ways to enter Create, over the production form and the story's services:
 *   separate - a start screen of two tiles, then the form (today's flow, refined tiles);
 *   inline   - one screen: the two ways are cards at the top of the form;
 *   hybrid   - the tiles on the first visit; later the form at once, with a switch at its top.
 * The copy lives here because only the chosen variant gets catalogue keys.
 */
export type CreateEntryVariant = 'separate' | 'inline' | 'hybrid';

const copy = {
  pl: {
    after: 'Po utworzeniu',
    outcome: {
      manual: 'Otwiera się specyfikacja z gotowymi dokumentami.',
      agent: 'Agent zaczyna pierwszy krok w nowej sesji.',
    },
    method: 'Sposób rozpoczęcia',
  },
  en: {
    after: 'After Create',
    outcome: {
      manual: 'The specification opens with its documents ready.',
      agent: 'The agent starts the first step in a new session.',
    },
    method: 'How to start',
  },
} as const;

function useCopy() {
  const { i18n } = useTranslation();

  return i18n.resolvedLanguage === 'pl' ? copy.pl : copy.en;
}

/** The agents that can start now, as their marks: what "With an agent" means in this project. */
function AgentMarks() {
  const { agents } = useCreateAgents();
  if (agents.status !== 'ready') {
    return null;
  }

  return (
    <span aria-hidden="true" className="flex items-center gap-2">
      {agents.providers
        .filter((provider) => agentCanStart(agents.catalogue, provider.providerId))
        .map((provider) => (
          <SessionProviderIcon key={provider.providerId} providerId={provider.providerId} />
        ))}
    </span>
  );
}

function StartTiles({ onChoose }: { onChoose: (id: CreateEntryPointId) => void }) {
  const { t } = useTranslation();
  const text = useMessage();
  const words = useCopy();

  return (
    <CreateShell>
      <div className="grid gap-6">
        <Typography as="h1" variant="title-lg">
          {t('create.start.title')}
        </Typography>
        <ul className="m-0 grid list-none items-stretch gap-4 p-0 @2xl:grid-cols-2">
          {projectEntryPoints.map((entry) => (
            <li key={entry.id} className="grid">
              <button
                type="button"
                className={cn(
                  choiceSurfaceClassName,
                  'grid grid-rows-[auto_1fr_auto] content-start gap-3 p-5',
                )}
                onClick={() => onChoose(entry.id)}
              >
                <span className="flex min-h-7 items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon name={entry.icon} className="text-status-info" />
                    <strong className="text-title-md">{text(entry.title)}</strong>
                  </span>
                  {entry.id === 'agent' ? <AgentMarks /> : null}
                </span>
                <span className="text-body-md text-content-secondary">{text(entry.text)}</span>
                <span className="grid gap-0.5 border-t border-border-subtle pt-3 text-body-sm">
                  <span className="text-content-muted">{words.after}</span>
                  <span className="text-content-primary">{words.outcome[entry.id]}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </CreateShell>
  );
}

/** Variant B: the two ways as the form's first decision, in the cards the form already uses. */
function MethodCards({
  method,
  onChange,
}: {
  method: CreateEntryPointId;
  onChange: (id: CreateEntryPointId) => void;
}) {
  const text = useMessage();
  const words = useCopy();
  const headingId = useId();
  const name = useId();

  return (
    <section aria-labelledby={headingId} className="@container grid gap-3">
      <Typography as="h2" id={headingId} variant="title-md">
        {words.method}
      </Typography>
      <ChoiceTileGroup
        aria-labelledby={headingId}
        columns="@lg:grid-cols-2"
        className="max-w-content-narrow"
      >
        {projectEntryPoints.map((entry) => (
          <ChoiceTile
            key={entry.id}
            name={name}
            value={entry.id}
            checked={method === entry.id}
            onSelect={() => onChange(entry.id)}
            icon={<Icon name={entry.icon} />}
            iconClassName="text-content-secondary"
            title={text(entry.title)}
            description={words.outcome[entry.id]}
          />
        ))}
      </ChoiceTileGroup>
    </section>
  );
}

/** Variant C, after the first visit: one line with the way to start and what it leads to. */
function MethodSwitch({
  method,
  onChange,
}: {
  method: CreateEntryPointId;
  onChange: (id: CreateEntryPointId) => void;
}) {
  const text = useMessage();
  const words = useCopy();

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <SegmentedControl
        aria-label={words.method}
        className="w-72 max-w-full"
        value={method}
        onValueChange={(value) => onChange(value as CreateEntryPointId)}
      >
        {projectEntryPoints.map((entry) => (
          <SegmentedControl.Item key={entry.id} value={entry.id}>
            <span className="inline-flex items-center gap-2">
              <Icon name={entry.icon} size="sm" />
              {text(entry.title)}
            </span>
          </SegmentedControl.Item>
        ))}
      </SegmentedControl>
      <Typography as="p" variant="body-sm" className="text-content-secondary">
        {words.outcome[method]}
      </Typography>
    </div>
  );
}

export function CreateEntryMock({
  variant,
  remembered,
}: {
  variant: CreateEntryVariant;
  /** `hybrid`: the way chosen last time; absent: the first visit. */
  remembered?: CreateEntryPointId;
}) {
  const [method, setMethod] = useState<CreateEntryPointId | undefined>(
    variant === 'inline' ? 'agent' : variant === 'hybrid' ? remembered : undefined,
  );
  const [draft, setDraft] = useState<CreateFormDraft>();
  if (!method) {
    return <StartTiles onChoose={setMethod} />;
  }

  const lead: ReactNode =
    variant === 'inline' ? (
      <MethodCards method={method} onChange={setMethod} />
    ) : variant === 'hybrid' ? (
      <MethodSwitch method={method} onChange={setMethod} />
    ) : undefined;

  return (
    <CreateProjectForm
      onStarted={() => undefined}
      initialDraft={draft}
      agentPath={method === 'agent'}
      lead={lead}
      onBack={(next) => {
        setDraft(next);
        setMethod(undefined);
      }}
      onUseManual={(next) => {
        setDraft(next);
        setMethod('manual');
      }}
    />
  );
}
