import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { installLiquidGlassExperiment } from '@nevo/ui';
import './app.css';

import { App } from './App';

// Disposable Liquid Glass experiment: inert unless ?appearance=liquid-glass opts in.
installLiquidGlassExperiment();

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root application mount');
}

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
