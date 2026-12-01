/*
 * DISPOSABLE EXPERIMENT (ideas.specflow-ui.liquid-glass-experiment). Not a product setting.
 *
 * Opt-in through the URL, remembered for the tab (sessionStorage):
 *   ?appearance=liquid-glass[&theme=dark|light]   enable / switch theme
 *   ?appearance=default                           back to the shipped appearance
 *
 * The optical (SVG displacement) renderer from the CRM reference was evaluated and removed: at
 * the fill the floating controls need for contrast, its effect was not visible (RESULTS.md).
 */

const STORAGE_KEY = 'nevo.experiment.liquid-glass';

type ExperimentTheme = 'dark' | 'light';

export interface LiquidGlassExperimentStatus {
  enabled: boolean;
  theme?: ExperimentTheme;
}

function readTheme(): ExperimentTheme | null {
  const params = new URLSearchParams(window.location.search);
  const appearance = params.get('appearance');
  if (appearance === 'default') {
    window.sessionStorage.removeItem(STORAGE_KEY);

    return null;
  }

  const stored = window.sessionStorage.getItem(STORAGE_KEY);
  if (appearance !== 'liquid-glass' && !stored) {
    return null;
  }

  const theme: ExperimentTheme = (params.get('theme') ?? stored) === 'light' ? 'light' : 'dark';
  window.sessionStorage.setItem(STORAGE_KEY, theme);

  return theme;
}

let status: LiquidGlassExperimentStatus | undefined;

/** Call once before the first render. Does nothing unless the URL or the tab opted in. */
export function installLiquidGlassExperiment(): LiquidGlassExperimentStatus {
  if (status) {
    return status;
  }

  const theme = typeof window === 'undefined' ? null : readTheme();
  if (!theme) {
    status = { enabled: false };

    return status;
  }

  const root = document.documentElement;
  root.dataset.nevoAppearance = 'liquid-glass';
  root.dataset.nevoTheme = theme;
  status = { enabled: true, theme };

  return status;
}
