import { useNavigate } from '@tanstack/react-router';
import { useApplicationCollection } from '../../../app/navigation/ApplicationLocation';

/** Leads to the Overview, where a Specification is closed and a closing is followed. */
export function useOpenOverview(specId: string): () => void {
  const navigate = useNavigate();
  const collection = useApplicationCollection();

  return () => void navigate({ to: '/specs/$specId', params: { specId }, search: { collection } });
}
