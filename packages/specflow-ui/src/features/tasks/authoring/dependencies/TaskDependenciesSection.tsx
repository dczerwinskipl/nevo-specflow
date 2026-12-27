import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconButton,
  InformationList,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Typography,
} from '@nevo/ui';
import type { TaskAuthoring } from '@nevo/specflow-contracts/workflow';
import { OperationalRow } from '../../../../shared/operational-list';
import { SectionAddButton, SectionCallToAction } from '../../../../shared/workspace-section';
import { SectionEditError } from '../SectionEditError';
import { OPEN_UP_TO, SupportSection } from '../SupportSection';
import { taskStatusSupporting } from '../../read-model';
import { useTaskCommands } from '../useTaskAuthoring';
import { AddDependencyDialog } from './AddDependencyDialog';
import { namedCandidates, type DependencyTask } from './dependencyModel';
import { productIcons } from '../../../../shared/product-icons';

export interface TaskDependenciesSectionProps {
  readonly specId: string;
  readonly taskId: string;
  /** The Task's title, as the Add dependencies dialog names it. */
  readonly taskTitle: string;
  readonly revision: string;
  readonly dependsOn: readonly string[];
  /** The other Tasks of the Specification (workspace rows). */
  readonly tasks: readonly DependencyTask[];
  /** The Engine's candidates (`taskAuthoring.dependencyCandidates`). */
  readonly candidates: TaskAuthoring['dependencyCandidates'];
  /** The projection allows editing the dependencies (only before the first start). */
  readonly editable: boolean;
  /** The Task has started: its dependencies are fixed. */
  readonly started: boolean;
  readonly onOpenTask: (taskId: string) => void;
  readonly onLoadLatest: () => void;
}

/** Depends on: the dependencies with their state; edited by checklist before the first start. */
export function TaskDependenciesSection({
  specId,
  taskId,
  taskTitle,
  revision,
  dependsOn,
  tasks,
  candidates,
  editable,
  started,
  onOpenTask,
  onLoadLatest,
}: TaskDependenciesSectionProps) {
  const { t } = useTranslation();
  const { edit } = useTaskCommands(specId, taskId);
  const [adding, setAdding] = useState(false);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const save = (next: readonly string[], onSuccess?: () => void) =>
    edit.mutate({ expectedRevision: revision, dependsOn: [...next] }, { onSuccess });
  const openPicker = () => {
    edit.reset();
    setAdding(true);
  };

  if (dependsOn.length === 0 && !editable) {
    return null;
  }

  return (
    <SupportSection
      id="task-dependencies-heading"
      title={t('taskAuthoring.section.dependsOn')}
      icon={productIcons.dependency}
      taskId={taskId}
      count={dependsOn.length > 0 ? dependsOn.length : undefined}
      items={dependsOn.length}
      openUpTo={OPEN_UP_TO.entries}
      // A dependency that no longer exists keeps the Task from starting: shown at once.
      holdsBlocker={dependsOn.some((id) => !byId.has(id))}
      actions={
        editable && dependsOn.length > 0 ? (
          <SectionAddButton label={t('taskAuthoring.dependencies.add')} onPress={openPicker} />
        ) : started && !editable ? (
          <FixedDependenciesButton />
        ) : undefined
      }
      dialogs={
        <>
          <AddDependencyDialog
            taskTitle={taskTitle}
            open={adding}
            onOpenChange={setAdding}
            candidates={namedCandidates(candidates, tasks)}
            pending={edit.isPending}
            error={
              edit.isError ? (
                <SectionEditError
                  inDialog
                  taskId={taskId}
                  error={edit.error}
                  onLoadLatest={onLoadLatest}
                />
              ) : undefined
            }
            onAdd={(ids) => save([...dependsOn, ...ids], () => setAdding(false))}
          />
        </>
      }
    >
      <div className="grid gap-3">
        {edit.isError && !adding ? (
          <SectionEditError taskId={taskId} error={edit.error} onLoadLatest={onLoadLatest} />
        ) : null}
        {dependsOn.length === 0 ? (
          <>
            <Typography as="p" variant="body-sm" className="text-content-secondary">
              {t('taskAuthoring.dependencies.none')}
            </Typography>
            <SectionCallToAction label={t('taskAuthoring.dependencies.add')} onPress={openPicker} />
          </>
        ) : null}
        {dependsOn.length > 0 ? (
          <InformationList>
            {dependsOn.map((id) => {
              const other = byId.get(id);

              return (
                <OperationalRow
                  key={id}
                  titleAs="h3"
                  primary={other?.title ?? id}
                  onPrimaryClick={other ? () => onOpenTask(id) : undefined}
                  // Lighter (owner, 2026-12-11): the Task by its title and its state; its key and
                  // type are its own screen's.
                  supporting={
                    other
                      ? // The dependency's state is its status, presented as on every surface.
                        taskStatusSupporting(other.statusId, other.statusLabel)
                      : {
                          text: t('taskAuthoring.dependencies.missingTask', { id }),
                          tone: 'attention',
                          icon: 'triangle-alert',
                        }
                  }
                  trailing={
                    editable ? (
                      <Menu modal={false}>
                        <MenuTrigger asChild>
                          <IconButton
                            icon="ellipsis"
                            size="sm"
                            aria-label={t('taskAuthoring.dependencies.actionsFor', { id })}
                          />
                        </MenuTrigger>
                        <MenuContent align="end">
                          <MenuItem
                            tone="danger"
                            onSelect={() => save(dependsOn.filter((other) => other !== id))}
                          >
                            {t('taskAuthoring.dependencies.remove')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    ) : undefined
                  }
                />
              );
            })}
          </InformationList>
        ) : null}
      </div>
    </SupportSection>
  );
}

/**
 * Add dependency on a started Task whose edit the Engine refuses: the section's `+` in place,
 * unavailable, and pressing it says why (owner, 2026-12-11: the reason where you try to edit, not a
 * standing line). A started Task the Engine still lets edit gets the ordinary `+`.
 */
function FixedDependenciesButton() {
  const { t } = useTranslation();
  const reasonId = useId();

  const reason = t('taskAuthoring.dependencies.fixed');

  return (
    <Popover>
      {/* The reason is the button's description (read without opening it) and the popover's text. */}
      <span id={reasonId} hidden>
        {reason}
      </span>
      <PopoverTrigger asChild>
        <IconButton
          icon="plus"
          size="sm"
          variant="ghost"
          aria-disabled
          aria-label={t('taskAuthoring.dependencies.add')}
          aria-describedby={reasonId}
          data-dependencies-fixed=""
        />
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={16} className="w-72 p-3">
        <Typography as="p" variant="body-sm">
          {reason}
        </Typography>
      </PopoverContent>
    </Popover>
  );
}
