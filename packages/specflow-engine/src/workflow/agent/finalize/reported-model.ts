import { ofSubject, loadSubject } from '../../operations/loaded-execution';
import { changeFor } from '../../operations/start';
import { agentAttemptBindingOf } from '../../state/model';
import type { WorkflowStore } from '../../state/store';
import type { AgentAttemptDependencies } from '../dependencies';
import type { AgentAttemptJournal } from '../journal/model';
import { agentRefusalOf } from './refusal';

/**
 * Records on the attempt the model its ended Turn said it ran on; writes nothing new when the record
 * says so already. It only informs, so a run SpecFlow refuses to interpret now (its definition
 * changed) goes without it: the Turn settles all the same.
 */
export async function recordReportedModel(
  { workflow }: AgentAttemptDependencies,
  store: WorkflowStore,
  journal: AgentAttemptJournal,
  model: string,
): Promise<void> {
  const { subject } = journal;
  const snapshot = await store.read(subject.specId);
  try {
    const loaded = loadSubject(workflow.catalogue, snapshot, subject);
    const record = loaded.run.attempts.find(
      (attempt) => agentAttemptBindingOf(attempt)?.attemptId === journal.operationId,
    );
    const binding = agentAttemptBindingOf(record);
    if (!record || !binding) {
      return;
    }

    if (binding.reportedModel === model) {
      // A replay publishes the pending store journal a crash left, if any.
      await store.apply(subject.specId, {});

      return;
    }

    const run = {
      ...loaded.run,
      attempts: loaded.run.attempts.map((attempt) =>
        attempt === record
          ? { ...attempt, hostData: { ...binding, reportedModel: model } }
          : attempt,
      ),
    };
    await store.apply(subject.specId, {
      ...changeFor(snapshot, loaded, run, loaded.revision),
      summary: `record the model of step ${record.step}${ofSubject(subject)} (attempt ${String(record.attempt)})`,
    });
  } catch (error) {
    if (!agentRefusalOf(error)) {
      throw error;
    }
  }
}
