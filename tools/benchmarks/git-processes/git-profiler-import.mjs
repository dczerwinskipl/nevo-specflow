import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';

const logFile = process.env.GIT_PROFILER_LOG;
if (logFile) {
  subscribe('nevo.specflow.engine.git-process-end', (msg) => {
    try {
      appendFileSync(logFile, JSON.stringify(msg) + '\n');
    } catch {
      // Profiling subscribers must never block execution.
    }
  });
}
