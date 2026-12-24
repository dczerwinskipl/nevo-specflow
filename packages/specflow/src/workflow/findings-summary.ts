import type { RunFindings } from '@nevo/specflow-engine';

/** The findings part of `workflow actions` and `workflow context`: the open ones, one line each. */
export function runFindingsLines(
  findings: Pick<RunFindings, 'open' | 'closed' | 'pending'> | undefined,
): string[] {
  if (!findings) {
    return [];
  }

  const { open, closed, pending } = findings;

  return [
    `Findings: ${String(open.length)} open; closed: ${String(closed.verified)} verified, ${String(closed.rejected)} rejected, ${String(closed['risk-accepted'])} risk accepted (see "workflow findings list")`,
    ...open.map(
      (finding) =>
        `  ${finding.id} [${finding.severity}] ${finding.place}: ${finding.answers.at(-1)?.kind ?? 'no answer'}`,
    ),
    ...(pending
      ? [`  ${String(pending.length)} more entries wait with the result for confirmation`]
      : []),
  ];
}
