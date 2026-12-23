import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { isHttpClientError } from '@nevo/http-client';
import { useTranslation } from 'react-i18next';
import { Typography, cn, useWorkspaceCapabilities } from '@nevo/ui';
import type { DemoCatalogue } from '@nevo/specflow-contracts/demo';
import { FlowParentBack } from '../../../../app/navigation/ApplicationLocation';
import { useAppServices } from '../../../../app/useAppServices';
import { useMessage } from '../../../../i18n/message';
import { useAnnouncer } from '../../../../shared/a11y/useAnnouncer';
import { AgentSession, type FreshChoice } from '../../../sessions';
import { restoreProviderDraft, useProviderDrafts } from '../../../sessions';
import { demoAgentCatalogue, demoWorkMode, initialDemoAgent } from '../start/demoAgents';
import { demoEntryPoints } from '../start/entryPoints';
import { AgentEntryUnavailable, noAgentCanStart } from '../start/AgentEntryUnavailable';
import { CreateStartSwitch } from '../start/CreateStartSwitch';
import { useStartWay } from '../start/useStartWay';
import { CreateBasicsSection } from '../options/CreateBasicsSection';
import { ArchetypeSection } from '../options/ArchetypeSection';
import {
  initialArchetypeChoice,
  refreshedArchetypeChoice,
  selectedArchetype,
  tickedTemplates,
  type ArchetypeChoice,
} from '../options/archetypeChoice';
import { CreateConfigurationNotice } from './CreateConfigurationNotice';
import { CreateFailurePanel } from '../errors/CreateFailurePanel';
import { CreateFooter } from './CreateFooter';
import { CreateFormHeader } from './CreateFormHeader';
import { CreateLeaveDialog } from './CreateLeaveDialog';
import { CreateShell } from '../CreateShell';
import { agentProblem, createReadiness } from './createReadiness';
import { demoCreationKeys } from '../api/api.demo';
import { useCreateLeaveGuard } from './useCreateLeaveGuard';
import { useCreateOptions } from '../options/useCreateOptions';
import {
  useCreateDemoSpecification,
  type CreateSubmission,
} from '../operation/useCreateDemoSpecification';
import { useRevealFailure } from '../errors/useRevealFailure';
import { CreateWorkspaceSection } from './CreateWorkspaceSection';
import {
  createControlWidth,
  createFormColumn,
  createFormColumns,
  createFormWidth,
} from '../createFormLayout';
import { firstChoiceControl } from './createGuide';
import { revealControl, useCreateGuide } from './useCreateGuide';
import {
  buildCreateSlug,
  buildCreateTarget,
  requestChoiceSnapshot,
} from '../workspace/model/createRequest';
import { useWorkspacePlace } from '../workspace/useWorkspacePlace';

export interface CreateDemoFormProps {
  catalogue: DemoCatalogue;
  onCreated: (id: string, document?: string) => void;
  onSession: (spec: string, session: string) => void;
  configurationUnavailable: boolean;
  onRefresh: () => void;
  /** Reads the catalogue again (after the archetypes changed under the form). */
  onRefreshCatalogue: () => Promise<DemoCatalogue | undefined>;
}

/**
 * The Create form: owns the values the user edits and composes the sections. The operation itself
 * (submit, replay, status check) is `useCreateDemoSpecification`; this component only reports the form
 * to it and renders its state.
 */
export function CreateDemoForm({
  catalogue,
  onCreated,
  onSession,
  configurationUnavailable,
  onRefresh,
  onRefreshCatalogue,
}: CreateDemoFormProps) {
  const { t } = useTranslation();
  const text = useMessage();
  const { demoCreationApi } = useAppServices();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const gitHeadingId = useId();
  const agentHeadingId = useId();
  const { announce, region } = useAnnouncer();

  const createOptions = useCreateOptions({
    queryKey: demoCreationKeys.createOptions,
    fetch: (signal) => demoCreationApi.createOptions(signal),
    isForbidden: (error) => isHttpClientError(error) && error.status === 403,
    refetchOnWindowFocus: true,
  });
  const { options: workspaceOptions } = createOptions;
  const place = useWorkspacePlace(createOptions, announce);

  const { supportsSplit } = useWorkspaceCapabilities();
  const { way: method, choose: chooseMethod } = useStartWay();
  const [title, setTitle] = useState(''),
    [archetypeChoice, setArchetypeChoice] = useState<ArchetypeChoice>(initialArchetypeChoice),
    [agent, setAgent] = useState<FreshChoice>(() => initialDemoAgent(catalogue));
  // The same agent picker as Run with agent, over the demo catalogue.
  const agentCatalogue = useMemo(() => demoAgentCatalogue(catalogue), [catalogue]);
  const providerDrafts = useProviderDrafts<FreshChoice>((remembered) =>
    agentCatalogue.status === 'ready'
      ? restoreProviderDraft(
          remembered,
          agentCatalogue.catalogue.providers.find((item) => item.id === remembered.providerId),
          undefined,
        )
      : remembered,
  );
  const workMode = demoWorkMode(catalogue, agent);

  const archetype = selectedArchetype(catalogue, archetypeChoice);
  const optionalDocumentIds = archetype ? tickedTemplates(archetype, archetypeChoice) : [];
  const configurationSnapshot = JSON.stringify({
    title,
    archetypeId: archetype?.id,
    optionalDocumentIds,
    providerId: agent.providerId,
    modelId: agent.modelId,
    effort: agent.effort,
    choice: requestChoiceSnapshot(place.choice, workspaceOptions, title),
  });
  const [initialConfiguration] = useState(configurationSnapshot);
  const configurationDirty = configurationSnapshot !== initialConfiguration;

  const { state, flags, actions } = useCreateDemoSpecification({
    catalogueRevision: catalogue.revision,
    snapshot: configurationSnapshot,
    onCreated,
    onSession,
    announce,
  });
  const { busy, uncertain, recovery, forbidden: forbiddenCreate } = flags;
  const failure = state.failure;

  const leaveGuard = useCreateLeaveGuard({
    unfinished: flags.unfinished,
    dirty: configurationDirty,
    isNavigationAllowed: actions.isNavigationAllowed,
  });
  const reveal = useRevealFailure(state.submitFailed, state.errorSeq, failure);

  const locked =
    busy ||
    uncertain ||
    recovery ||
    forbiddenCreate ||
    configurationUnavailable ||
    createOptions.forbidden;
  const { prerequisite, problemField, canSubmit } = createReadiness({
    method,
    title,
    catalogue,
    archetype,
    agent,
    workspaceState: createOptions.state,
    choice: place.choice,
    configurationUnavailable,
    forbiddenCreate,
  });

  // A blocked Create leads to the first faulty field in the form's order (`createReadiness`).
  const switchRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const archetypeRef = useRef<HTMLDivElement>(null);
  const providersRef = useRef<HTMLDivElement>(null);
  const modelTriggerRef = useRef<HTMLButtonElement>(null);
  const effortTriggerRef = useRef<HTMLButtonElement>(null);
  const showPrerequisite = Boolean(prerequisite) && !uncertain && !recovery;
  const reason = showPrerequisite && prerequisite ? text(prerequisite) : undefined;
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
  // The agent's own problem is said under the picker once Create was tried.
  const agentIssue = tried && method === 'agent' ? agentProblem(catalogue, agent) : undefined;

  // Focus starts at the heading. A change between the wide and the narrow shell moves the form in
  // the page and drops focus: only then it returns there, never out of a field in use.
  const shown = useRef(false);
  useEffect(() => {
    if (!shown.current || document.activeElement === document.body) {
      headingRef.current?.focus();
    }

    shown.current = true;
  }, [supportsSplit]);

  const refreshOptions = () =>
    void place.refresh({
      failure,
      dismissFailure: actions.dismissFailure,
      fallbackFocus: () => submitRef.current?.focus(),
    });

  const submission = (): CreateSubmission => {
    const chosen = archetype!;
    const slug = workspaceOptions
      ? buildCreateSlug(place.choice, workspaceOptions, title)
      : undefined;

    return {
      title,
      archetype: { id: chosen.id, version: chosen.version, optionalDocumentIds },
      slug,
      buildTarget: () =>
        workspaceOptions ? buildCreateTarget(place.choice, workspaceOptions, title) : undefined,
      ...(method === 'agent'
        ? {
            session: {
              providerId: agent.providerId,
              modelId: agent.modelId,
              ...(agent.effort ? { effort: agent.effort } : {}),
              mode: workMode?.id ?? '',
            },
          }
        : {}),
      snapshot: configurationSnapshot,
      onFailed: (next) => place.reportFailure(next, { slug }),
    };
  };

  const working = busy || state.checking;
  // Only the form's own values block Create in place (focusable, `aria-disabled`); an operation in
  // progress, a forbidden Create or a stale configuration disable it.
  const settled = !uncertain && !recovery;
  const submitDisabled =
    working ||
    (settled && (forbiddenCreate || configurationUnavailable || createOptions.forbidden));
  const submitBlocked = settled && !canSubmit;
  const submitLabel = working
    ? uncertain || recovery
      ? t('create.submit.checking')
      : t('create.submit.preparing')
    : recovery
      ? t('create.submit.checkOperation')
      : uncertain
        ? t('create.submit.checkResult')
        : method === 'agent'
          ? t('create.submit.createAndOpen')
          : t('create.submit.create');
  const note = uncertain || recovery ? t('create.footer.operationKept') : '';

  // DOM and Tab order follow basics, archetype/documents, workspace/settings, then Agent.
  const whatSections: ReactNode[] = [
    <CreateBasicsSection
      key="basics"
      title={title}
      locked={locked}
      onTitleChange={setTitle}
      tried={tried}
      inputRef={nameRef}
    />,
    <div key="archetype" ref={archetypeRef} className="min-w-0">
      <ArchetypeSection
        state={{ status: 'ready', catalogue }}
        choice={archetypeChoice}
        locked={locked}
        onChange={setArchetypeChoice}
        error={tried && !archetype ? t('create.prerequisite.archetype') : undefined}
      />
    </div>,
  ];
  const whoAndWhereSections: ReactNode[] = [
    <CreateWorkspaceSection
      key="git"
      headingId={gitHeadingId}
      createOptions={createOptions}
      place={place}
      locked={locked}
      title={title}
      onRefresh={refreshOptions}
      onAnnounce={announce}
      showRequired={tried}
    />,
    method === 'agent' && (
      <fieldset
        key="agent"
        disabled={locked}
        aria-labelledby={agentHeadingId}
        className="m-0 grid min-w-0 gap-4 border-0 p-0"
      >
        <div className={cn('grid gap-1', createControlWidth)}>
          <Typography as="h2" id={agentHeadingId} variant="title-md">
            {t('create.agent.initialTitle')}
          </Typography>
          <Typography as="p" variant="body-md" className="text-content-secondary">
            {t('create.agent.introInitial')}
          </Typography>
        </div>
        <div ref={providersRef} className="min-w-0">
          <AgentSession
            mode="fresh"
            sideBySide
            role={t('workflowExecution.agent.roleFallback')}
            launch={undefined}
            catalogue={agentCatalogue}
            choice={agent}
            labelledBy={agentHeadingId}
            workMode={workMode?.title}
            onChoice={(next) => setAgent(providerDrafts.select(agent, next))}
            modelTriggerRef={modelTriggerRef}
            effortTriggerRef={effortTriggerRef}
          />
        </div>
        {agentIssue?.field && (
          <p role="alert" className="m-0 text-body-sm text-content-error">
            {text(agentIssue.message)}
          </p>
        )}
      </fieldset>
    ),
  ].filter(Boolean);
  // Under the last section, in the scrolling form: what went wrong and how to go on. The pinned
  // footer stays one line; a failure is revealed here (`useRevealFailure`).
  const failureRegion = (
    <div ref={reveal.actionRegion} className="grid max-w-content-form gap-4 empty:hidden">
      {configurationUnavailable && <CreateConfigurationNotice onRefresh={onRefresh} />}
      {failure && (
        <CreateFailurePanel
          failure={failure}
          state={state}
          workspaceOptions={workspaceOptions}
          typedTitle={title.trim()}
          refreshing={createOptions.fetching}
          announce={announce}
          onRefresh={refreshOptions}
          onRefreshArchetypes={() =>
            void (async () => {
              const code = failure.kind === 'catalogue-stale' ? failure.code : undefined;
              const fresh = await onRefreshCatalogue();
              if (!fresh || !code) {
                return;
              }

              setArchetypeChoice((current) => refreshedArchetypeChoice(current, code));
              actions.dismissFailure();
              announce(t('create.archetype.refreshed'));
            })()
          }
          onUseAutomaticName={() => {
            place.chooseAutomaticBranch();
            actions.dismissFailure();
          }}
          onUseCustomName={() => {
            place.chooseCustomBranch();
            actions.dismissFailure();
          }}
        />
      )}
    </div>
  );

  return (
    <CreateShell
      columns
      form={{
        onSubmit: (event) => {
          event.preventDefault();
          if (recovery) {
            void actions.submit(submission());

            return;
          }

          if (busy) {
            return;
          }

          if (uncertain || canSubmit) {
            reveal.captureSubmit(event);
            void actions.submit(submission());

            return;
          }

          // Blocked by the form's values (a click, Enter or Space on Create, Enter in a field):
          // nothing is sent; lead to the first faulty field instead.
          if (!locked) {
            guide();
          }
        },
      }}
      footer={
        <CreateFooter
          submitRef={submitRef}
          prerequisite={reason}
          note={note}
          submitLabel={submitLabel}
          submitDisabled={submitDisabled}
          submitBlocked={submitBlocked}
          onGuide={problemField && reason && !locked ? guide : undefined}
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
                entryPoints={demoEntryPoints}
                value={method}
                onChange={chooseMethod}
                disabled={locked}
                notice={
                  method === 'agent' &&
                  agentCatalogue.status === 'ready' &&
                  noAgentCanStart(agentCatalogue) ? (
                    <AgentEntryUnavailable
                      agents={agentCatalogue}
                      refreshing={false}
                      onRefresh={onRefresh}
                      focusFallback={() => firstChoiceControl(switchRef.current)}
                    />
                  ) : undefined
                }
              />
            </>
          }
          heading={t('create.heading.specification')}
        />
        <div className={createFormColumns}>
          <div className={createFormColumn}>{whatSections}</div>
          <div className={createFormColumn}>{whoAndWhereSections}</div>
        </div>
        {failureRegion}
        {region}
      </div>
      <CreateLeaveDialog guard={leaveGuard} />
    </CreateShell>
  );
}
