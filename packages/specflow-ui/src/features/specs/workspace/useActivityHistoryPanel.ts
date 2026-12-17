import { useHistoryPanel } from '../../../shared/history-panel/useHistoryPanel';
import { useHistoryPanelChoice } from '../SpecificationStateProvider';

export { useHistoryPanel };

/** Activity history as the declarative Secondary of Specification Overview ({@link useHistoryPanel}). */
export function useActivityHistoryPanel(specId: string, hasEntries: boolean) {
  return useHistoryPanel(useHistoryPanelChoice(specId), hasEntries);
}
