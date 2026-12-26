import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Field, TextArea, TextInput, cn } from '@nevo/ui';
import { isApiError } from '../../../../api';
import { FlowParentBack } from '../../../../app/navigation/ApplicationLocation';
import { useAppServices } from '../../../../app/useAppServices';
import { useMessage } from '../../../../i18n/message';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import type { RequestAttempt } from '../../../../shared/operations/retainedRequest';
import { agentDisplayName } from '../../../../shared/agents/agentDisplayName';
import { projectCreationKeys } from '../api/api.project';
import { documentCatalogueKeys } from '../../../documents/read-model';
import { CreateFooter } from './CreateFooter';
import { CreateFormHeader } from './CreateFormHeader';
import { CreateLeaveDialog } from './CreateLeaveDialog';
import { CreateShell } from '../CreateShell';
import {
  useCreateOperationStorage,
  type CreateDraftAgent,
  type CreateFormDraft,
  type SentCreateRequest,
} from '../operation/createOperationStorage';
import {
  createGoalMaxLength,
  createTitleMaxLength,
  projectCreateReadiness,
} from './createProjectReadiness';
import { startCreate } from '../operation/startCreate';
import { useCreateLeaveGuard } from './useCreateLeaveGuard';
import { useFreshRemoteBase } from '../options/useFreshRemoteBase';
import { useCreateOptions } from '../options/useCreateOptions';
import { ArchetypeSection, type ArchetypeCatalogueState } from '../options/ArchetypeSection';
import { archetypeAvailabilityProblem } from '../../archetypeAvailability';
import {
  archetypeSelection,
  documentsToCreate,
  initialArchetypeChoice,
  refreshedArchetypeChoice,
  selectedArchetype,
  type ArchetypeChoice,
} from '../options/archetypeChoice';
import { CreateWorkspaceSection } from './CreateWorkspaceSection';
import { createFormColumn, createFormColumns, createFormWidth } from '../createFormLayout';
import { firstChoiceControl } from './createGuide';
import { revealControl, useCreateGuide } from './useCreateGuide';
import { buildCreateFacts } from '../workspace/model/createFacts';
import {
  buildCreateSlug,
  buildCreateTarget,
  requestChoiceSnapshot,
} from '../workspace/model/createRequest';
import type { WorkspaceChoice } from '../workspace/model/workspaceChoice';
import { activeTile } from '../workspace/model/workspaceTiles';
import { useWorkspacePlace } from '../workspace/useWorkspacePlace';
import type { FreshChoice } from '../../../sessions';
import { AgentEntryUnavailable, noAgentCanStart } from '../start/AgentEntryUnavailable';
import { CreateStartSwitch } from '../start/CreateStartSwitch';
import { projectEntryPoints } from '../start/entryPoints';
import { useCreateAgents } from '../start/useCreateAgents';
import { useStartWay } from '../start/useStartWay';
import {
  agentCanStart,
  restoreProviderDraft,
  roleChoice,
  roleProvider,
  startableAgents,
  useKeptDefault,
  useProviderDrafts,
} from '../../../sessions';
import { CreateFirstStepNotice } from './CreateFirstStepNotice';
import { CreateAgentStepSection } from './CreateAgentStepSection';

/**
 * The Create form of a project Runtime: the specification name, an optional goal and where it
 * lives (new worktree, main workspace or an existing one). Its first line chooses the way to start
 * (`CreateStartSwitch`); switching keeps every entry. The agent path (`agentPath`) is the same
 * form with one extension: the independent Agent section after the workspace, its readiness rule, its submit
 * label and note, and the "then run the first step with this agent" intent in the request. Submitting only prepares the request
 * (`startCreate`: retained operation id, stored request and draft) and hands over to the progress
 * page, which sends, watches and reports it. Each concern has its own owner: the options
 * (`useCreateOptions`), the place choice (`useWorkspacePlace`) and the operation (the page); this
 * component wires the first two to the form fields.
 *
 * The fields start from `initialDraft` when the start flow carries one ("Back to form" of an
 * operation's page); otherwise the form is empty.
 */
export function CreateProjectForm({
  onStarted,
  initialDraft,
}: {
  /** The request is stored: continue on the page of this operation. */
  onStarted: (operationId: string) => void;
  /** The values the fields start from; absent: an empty form. */
  initialDraft?: CreateFormDraft | undefined;
}) {
  const { t } = useTranslation();
  const text = useMessage();
  const { projectCreationApi } = useAppServices();
  const storage = useCreateOperationStorage();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const gitHeadingId = useId();
  const attempt = useRef<RequestAttempt<SentCreateRequest> | null>(null);
  const started = useRef(false);
  const { announce, region } = useAnnouncer();
  const [unprepared, setUnprepared] = useState(false);

  const draft = initialDraft;
  const start = useStartWay(draft && (draft.agent ? 'agent' : 'manual'));
  const agentPath = start.way === 'agent';
  const switchRef = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState(draft?.title ?? '');
  const [goal, setGoal] = useState(draft?.goal ?? '');
  // Back to form after the archetypes changed: the choice is kept (if it still exists) with the
  // new default ticks; after an unknown archetype the default archetype is selected.
  // The agent the owner picked (absent: the first one that can start, with the model and effort the
  // first step's role names for it, derived below).
  const [agentChoice, setAgentChoice] = useState<FreshChoice | undefined>(() =>
    draft?.agent
      ? {
          providerId: draft.agent.providerId,
          modelId: draft.agent.modelId,
          ...(draft.agent.effort ? { effort: draft.agent.effort } : {}),
        }
      : undefined,
  );
  const [archetypeChoice, setArchetypeChoice] = useState<ArchetypeChoice>(() => {
    const restored = draft?.archetype ?? initialArchetypeChoice;

    return draft?.failure?.kind === 'catalogue-stale'
      ? refreshedArchetypeChoice(restored, draft.failure.code)
      : restored;
  });
  // The catalogue is read on every visit: Create checks its revision.
  const archetypes = useQuery({
    // One cache entry with the documents feature (same route): a refresh here refreshes both.
    queryKey: documentCatalogueKeys.catalogue('project'),
    queryFn: ({ signal }) => projectCreationApi.archetypes(signal),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
  });
  const catalogue = archetypes.data;
  const archetype = selectedArchetype(catalogue, archetypeChoice);
  const archetypeState: ArchetypeCatalogueState = catalogue
    ? { status: 'ready', catalogue }
    : archetypes.isError
      ? { status: 'error', retry: () => refreshArchetypes() }
      : { status: 'loading' };

  const createOptions = useCreateOptions({
    queryKey: projectCreationKeys.createOptions,
    fetch: (signal) => projectCreationApi.createOptions(signal),
    isForbidden: (error) => isApiError(error) && error.kind === 'forbidden',
    refetchOnWindowFocus: false,
  });
  const { options: workspaceOptions } = createOptions;
  useFreshRemoteBase(projectCreationKeys.createOptions);
  const place = useWorkspacePlace(
    createOptions,
    announce,
    draft && { choice: draft.choice, failure: draft.failure },
  );

  // What an edit is measured against. The fields are taken on the first render; the place choice
  // only once the options are there, because only then can a restored draft's overrides be read
  // (before that, its snapshot has none, and the arriving options would look like an edit).
  const fieldsSnapshot = JSON.stringify({ title, goal, archetype: archetypeChoice });
  const choiceSnapshot = JSON.stringify(
    requestChoiceSnapshot(place.choice, workspaceOptions, title),
  );
  const [initialFields] = useState(fieldsSnapshot);
  const [initialChoice, setInitialChoice] = useState(() =>
    workspaceOptions ? choiceSnapshot : undefined,
  );
  if (initialChoice === undefined && workspaceOptions) {
    setInitialChoice(choiceSnapshot);
  }

  const edited =
    fieldsSnapshot !== initialFields ||
    (initialChoice !== undefined && choiceSnapshot !== initialChoice);

  // The agent path: the agents that can start and the one the Specification's first step runs with, by
  // default the first its role prefers that can start, else any that can. When a separate worktree is
  // selected, checkout-bound providers are marked unavailable before Create runs.
  const tile = workspaceOptions ? activeTile(place.choice, workspaceOptions) : null;
  const createAgents = useCreateAgents(agentPath, tile === 'new' || tile === 'existing');
  const { agents } = createAgents;
  const readyAgents = agents.status === 'ready' ? agents : undefined;
  const startable = readyAgents ? startableAgents(readyAgents.catalogue) : [];
  const firstStep = archetype?.firstStep;
  const defaultId = useKeptDefault(
    roleProvider(startable, firstStep?.roleAgents)?.id,
    startable.map(({ id }) => id),
    JSON.stringify([archetype?.id, tile]),
  );
  const defaultProvider = readyAgents?.providers.find(
    (provider) => provider.providerId === defaultId,
  );
  const agent: FreshChoice =
    agentChoice ??
    (defaultProvider
      ? roleChoice(defaultProvider, firstStep?.roleAgents)
      : { providerId: '', modelId: '' });
  const providerDrafts = useProviderDrafts<FreshChoice>((remembered) =>
    readyAgents
      ? restoreProviderDraft(
          remembered,
          readyAgents.catalogue.providers.find((item) => item.id === remembered.providerId),
          undefined,
        )
      : remembered,
  );
  const chosenProvider = readyAgents?.providers.find(
    (item) => item.providerId === agent.providerId,
  );
  const chosenModel = chosenProvider?.models.find((item) => item.modelId === agent.modelId);
  // The project's limit of agents at once, checked as Run with agent checks it: explained in the
  // Agent section before submit instead of a Create whose agent then does not start.
  const admissionApi = projectCreationApi.agentAdmission;
  const admission = useQuery({
    queryKey: projectCreationKeys.agentAdmission,
    queryFn: ({ signal }) => admissionApi!(signal),
    enabled: agentPath && admissionApi !== undefined,
    staleTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  const agentBlocker = admission.data?.blocker;
  const admissionState =
    !agentPath || admissionApi === undefined || admission.isError
      ? ('ready' as const)
      : admission.isPending
        ? ('loading' as const)
        : agentBlocker
          ? ('blocked' as const)
          : ('ready' as const);

  // Only unsaved edits ask before leaving; an operation outlives this screen (it has its page).
  const leaveGuard = useCreateLeaveGuard({
    unfinished: false,
    dirty: edited,
    isNavigationAllowed: () => started.current,
  });

  const locked = createOptions.forbidden;
  const unavailableArchetypes = archetypeAvailabilityProblem(catalogue);
  const unavailableArchetypesId = useId();
  const { prerequisite, problemField, canSubmit } = projectCreateReadiness({
    title,
    goal,
    workspaceState: createOptions.state,
    choice: place.choice,
    forbidden: createOptions.forbidden,
    archetypesLoading: archetypes.isPending,
    archetypesFailed: archetypes.isError,
    archetype,
    archetypeUnavailable: unavailableArchetypes,
    ...(agentPath
      ? {
          agent: {
            firstStep,
            agents: agents.status,
            anyAvailable: startable.length > 0,
            chosenAvailable: readyAgents
              ? agentCanStart(readyAgents.catalogue, agent.providerId)
              : false,
            modelValid: Boolean(
              chosenProvider &&
              (chosenModel ?? (chosenProvider.models.length === 0 && !agent.modelId)),
            ),
            effortValid:
              agent.effort === undefined || Boolean(chosenModel?.efforts?.includes(agent.effort)),
            admission: admissionState,
          },
        }
      : {}),
  });

  // Back from a name the Engine refused (invalid or too long path): the name says so until edited.
  const [nameRefused, setNameRefused] = useState(draft?.failure?.kind === 'name-invalid');
  const nameRef = useRef<HTMLInputElement>(null);
  const archetypeRef = useRef<HTMLDivElement>(null);
  const providersRef = useRef<HTMLDivElement>(null);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const effortTriggerRef = useRef<HTMLButtonElement>(null);
  const catalogueRefreshFocus = useRef<HTMLElement | null>(null);

  function refreshArchetypes() {
    const active = document.activeElement;
    catalogueRefreshFocus.current =
      active instanceof HTMLElement && archetypeRef.current?.contains(active) ? active : null;
    void archetypes.refetch();
  }

  useEffect(() => {
    if (archetypes.isFetching) {
      return;
    }

    const origin = catalogueRefreshFocus.current;
    catalogueRefreshFocus.current = null;
    if (
      origin &&
      !archetypes.isError &&
      catalogue?.archetypes.length &&
      (document.activeElement === origin ||
        (!origin.isConnected && document.activeElement === document.body))
    ) {
      firstChoiceControl(archetypeRef.current)?.focus();
    }
  }, [archetypes.isFetching, archetypes.isError, catalogue]);
  const reason = prerequisite ? text(prerequisite) : undefined;
  const { tried, guide } = useCreateGuide({
    problemField,
    reason,
    announce,
    focusField: (field) => {
      if (field === 'name') {
        revealControl(nameRef.current);
      } else if (field === 'archetype') {
        revealControl(firstChoiceControl(archetypeRef.current));
      } else if (field === 'provider') {
        revealControl(firstChoiceControl(providersRef.current));
      } else if (field === 'model') {
        revealControl(modelTriggerRef.current ?? firstChoiceControl(providersRef.current));
      } else if (field === 'effort') {
        const effort = effortTriggerRef.current;
        revealControl(
          (effort && !effort.disabled ? effort : modelTriggerRef.current) ??
            firstChoiceControl(providersRef.current),
        );
      } else {
        place.handleRef.current?.focusProblem(field);
      }
    },
  });
  // An empty name says so at the field once the owner typed and left it empty, or once Create was
  // tried; passing through the empty field says nothing.
  const nameEdited = useRef(false);
  const [nameLeft, setNameLeft] = useState(false);
  const nameMissing = !title.trim() && (tried || nameLeft);
  useEffect(() => {
    if (nameRefused) {
      nameRef.current?.focus();
    } else {
      headingRef.current?.focus();
    }
    // Once, on arrival: the refusal decides where focus starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refreshOptions = () =>
    void place.refresh({
      failure: null,
      dismissFailure: () => undefined,
      fallbackFocus: () => submitRef.current?.focus(),
    });

  /** An archetype whose first step no agent starts: this form goes on without one. */
  const useManually = () => {
    flushSync(() => start.setWay('manual'));
    // The pressed action is gone with the agent path: focus says what is chosen now.
    firstChoiceControl(switchRef.current)?.focus();
  };

  /** The agent as the progress page names it: the agent and model the form showed, and the step. */
  const agentDraft = (): CreateDraftAgent => {
    const provider = readyAgents?.providers.find(
      (candidate) => candidate.providerId === agent.providerId,
    );
    const model = provider?.models.find((candidate) => candidate.modelId === agent.modelId);
    // The shared formatter, with the effort the picker shows ("Claude Code · Opus 5.5 · high").
    const label = agentDisplayName({
      provider: agent.providerId,
      providerTitle: provider?.title,
      model: agent.modelId || undefined,
      modelTitle: model?.title,
      effort: agent.effort,
    });

    return {
      ...agent,
      ...(label ? { label } : {}),
      ...(firstStep ? { firstStepTitle: firstStep.title } : {}),
    };
  };

  /** What the form says this Create does, so the progress page can state it without guessing. */
  const factsOf = (choice: WorkspaceChoice) => {
    const facts = workspaceOptions && buildCreateFacts(choice, workspaceOptions, title);

    return facts ? { facts } : {};
  };

  const submit = () => {
    if (!canSubmit || started.current || !catalogue || !archetype) {
      return;
    }

    const slug = workspaceOptions
      ? buildCreateSlug(place.choice, workspaceOptions, title)
      : undefined;
    const request = startCreate({
      attempt,
      storage,
      draft: {
        title,
        goal,
        choice: place.choice,
        archetype: archetypeChoice,
        archetypeTitle: archetype.title,
        documentFiles: documentsToCreate(archetype, archetypeChoice),
        ...factsOf(place.choice),
        ...(agentPath ? { agent: agentDraft() } : {}),
      },
      selection: archetypeSelection(catalogue, archetype, archetypeChoice),
      ...(agentPath
        ? {
            firstStep: {
              run: 'agent' as const,
              provider: agent.providerId,
              ...(agent.modelId ? { model: agent.modelId } : {}),
              ...(agent.effort ? { effort: agent.effort } : {}),
            },
          }
        : {}),
      slug,
      buildTarget: () =>
        workspaceOptions ? buildCreateTarget(place.choice, workspaceOptions, title) : undefined,
    });
    if (!request) {
      // Nothing was stored or sent: the form stays usable.
      setUnprepared(true);
      announce(t('create.errors.failed.title'));

      return;
    }

    started.current = true;
    onStarted(request.operationId);
  };

  return (
    <CreateShell
      columns
      form={{
        onSubmit: (event) => {
          event.preventDefault();
          if (!canSubmit) {
            // Blocked by the form's values (a click, Enter or Space on Create, Enter in a field):
            // nothing is prepared or sent; lead to the first faulty field instead.
            if (!locked && !unavailableArchetypes) {
              guide();
            } else if (reason) {
              announce(reason);
            }

            return;
          }

          submit();
        },
      }}
      footer={
        <CreateFooter
          submitRef={submitRef}
          prerequisite={unavailableArchetypes ? undefined : reason}
          blockedDescriptionId={unavailableArchetypes ? unavailableArchetypesId : undefined}
          note=""
          submitLabel={agentPath ? t('create.agentStep.submit') : t('create.submit.create')}
          submitDisabled={locked}
          submitBlocked={!canSubmit}
          onGuide={problemField && !locked ? guide : undefined}
          {...(problemField === 'name' ? { guideLabel: t('create.guide.enterName') } : {})}
        />
      }
    >
      <div className={cn('grid gap-6', createFormWidth)}>
        <CreateFormHeader
          headingRef={headingRef}
          lead={
            <>
              <FlowParentBack view="new-specification" />
              <CreateStartSwitch
                switchRef={switchRef}
                entryPoints={projectEntryPoints}
                value={start.way}
                onChange={start.choose}
                disabled={locked}
                notice={
                  agentPath && agents.status === 'ready' && noAgentCanStart(agents) ? (
                    <AgentEntryUnavailable
                      agents={agents}
                      refreshing={createAgents.refreshing}
                      onRefresh={createAgents.refresh}
                      focusFallback={() => firstChoiceControl(switchRef.current)}
                    />
                  ) : undefined
                }
              />
            </>
          }
          heading={t('create.heading.specification')}
        />
        {/* Reading and Tab order follow the independent sections. */}
        <div className={createFormColumns}>
          <div className={createFormColumn}>
            <div className="grid gap-4">
              <Field invalid={nameRefused || nameMissing}>
                <Field.Label>{t('create.nameLabel')}</Field.Label>
                <TextInput
                  ref={nameRef}
                  value={title}
                  maxLength={createTitleMaxLength}
                  disabled={locked}
                  onChange={(event) => {
                    setUnprepared(false);
                    setNameRefused(false);
                    // Only a name once typed is a name left empty: a keyboard's empty input
                    // events (composition, autocorrect) on a fresh field are not.
                    if (event.target.value.trim()) {
                      nameEdited.current = true;
                    }

                    setTitle(event.target.value);
                  }}
                  onBlur={() => setNameLeft(nameEdited.current)}
                  placeholder={t('create.namePlaceholder')}
                />
                {nameRefused ? (
                  <Field.Error>{t('create.errors.nameInvalid.field')}</Field.Error>
                ) : nameMissing ? (
                  <Field.Error>{t('create.prerequisite.title')}</Field.Error>
                ) : null}
              </Field>
              <Field>
                <Field.Label>{t('create.project.goalLabel')}</Field.Label>
                <TextArea
                  minRows={3}
                  maxRows={10}
                  autoGrow
                  value={goal}
                  maxLength={createGoalMaxLength}
                  disabled={locked}
                  onChange={(event) => setGoal(event.target.value)}
                  placeholder={t('create.project.goalPlaceholder')}
                />
                <Field.Description>
                  {agentPath ? t('create.agentStep.goalHelp') : t('create.project.goalHelp')}
                </Field.Description>
              </Field>
            </div>
            <div ref={archetypeRef} className="min-w-0">
              <ArchetypeSection
                firstStepNotice={
                  agentPath && archetype ? (
                    <CreateFirstStepNotice firstStep={firstStep} onUseManual={useManually} />
                  ) : undefined
                }
                state={archetypeState}
                unavailableReasonId={unavailableArchetypesId}
                choice={archetypeChoice}
                locked={locked}
                onChange={setArchetypeChoice}
                onRefresh={refreshArchetypes}
                refreshing={archetypes.isFetching}
                error={
                  tried && catalogue && catalogue.archetypes.length > 0 && !archetype
                    ? t('create.prerequisite.archetype')
                    : undefined
                }
              />
              {archetypes.isError && catalogue && (
                <Alert
                  tone="attention"
                  role="alert"
                  title={t('create.archetype.refreshFailed')}
                  className="mt-3 max-w-content-narrow"
                >
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={archetypes.isFetching}
                    onClick={refreshArchetypes}
                  >
                    {t('common.retry')}
                  </Button>
                </Alert>
              )}
            </div>
          </div>
          <div className={createFormColumn}>
            <CreateWorkspaceSection
              headingId={gitHeadingId}
              createOptions={createOptions}
              place={place}
              locked={locked}
              title={title}
              onRefresh={refreshOptions}
              onAnnounce={announce}
              showRequired={tried}
            />
            {agentPath && (
              <CreateAgentStepSection
                firstStep={firstStep}
                agents={agents}
                refreshing={createAgents.refreshing}
                onRefresh={createAgents.refresh}
                choice={agent}
                onChoice={(next) => setAgentChoice(providerDrafts.select(agent, next))}
                providersRef={providersRef}
                modelTriggerRef={modelTriggerRef}
                effortTriggerRef={effortTriggerRef}
                blocker={agentBlocker}
                blockerCheckFailed={admission.isError}
                checkingBlocker={admission.isFetching}
                onCheckBlocker={() => void admission.refetch()}
              />
            )}
          </div>
        </div>
        {unprepared && (
          <Alert
            role="alert"
            tone="attention"
            title={t('create.errors.failed.title')}
            className="max-w-content-form"
          >
            <p>{t('create.errors.failed.body')}</p>
          </Alert>
        )}
        {region}
      </div>
      <CreateLeaveDialog guard={leaveGuard} />
    </CreateShell>
  );
}
