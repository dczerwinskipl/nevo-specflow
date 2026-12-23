import { describe, expect, it } from 'vitest';

import { agentStartProgressSteps } from './agentStartProgress';

describe('the stages of an agent start', () => {
  it('names each reported stage and leaves out the ones the start passed over', () => {
    expect(
      agentStartProgressSteps([
        { id: 'checking', status: 'done' },
        { id: 'recording', status: 'done' },
        { id: 'opening-session', status: 'skipped' },
        { id: 'starting-agent', status: 'running' },
        { id: 'a-newer-stage', status: 'pending' },
      ]),
    ).toEqual([
      {
        id: 'checking',
        label: { key: 'workflowExecution.agent.progress.checking' },
        status: 'done',
      },
      {
        id: 'recording',
        label: { key: 'workflowExecution.agent.progress.recording' },
        status: 'done',
      },
      {
        id: 'starting-agent',
        label: { key: 'workflowExecution.agent.progress.starting-agent' },
        status: 'running',
      },
    ]);
  });

  it('uses session-reuse wording when reusing an existing session', () => {
    const steps = agentStartProgressSteps(
      [
        { id: 'checking', status: 'done' },
        { id: 'opening-session', status: 'running' },
        { id: 'starting-agent', status: 'pending' },
      ],
      { reusing: true },
    );
    expect(steps.map((step) => step.label.key)).toEqual([
      'workflowExecution.agent.progress.checking',
      'workflowExecution.agent.progress.preparing-session',
      'workflowExecution.agent.progress.starting-agent',
    ]);
  });
});
