import { createLocalPreference } from '../../../shared/state/localPreference';

/** The projects whose reader does not want the hint about CI on `specs/` any more. */
const dismissed = createLocalPreference<readonly string[]>({
  key: 'nevo-specflow.ci-skip-hint.dismissed',
  parse: (value) =>
    Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [],
  fallback: [],
});

/** Whether the hint was dismissed in the project, and dismissing it there. */
export function useSkipHintDismissal(projectId: string | undefined) {
  const projects = dismissed.useValue();

  return {
    dismissed: projectId !== undefined && projects.includes(projectId),
    dismiss: () => {
      if (projectId !== undefined) {
        dismissed.write([...dismissed.read().filter((id) => id !== projectId), projectId]);
      }
    },
  };
}
