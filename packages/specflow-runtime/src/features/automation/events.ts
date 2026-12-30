/** Published after an Automation record write changes its standing number. */
export interface AutomationStandingChanged {
  readonly specId: string;
  readonly number: number;
}

/** What Automation says after persisting a meaningful standing transition. */
export interface AutomationEvents {
  'automation.standing-changed': AutomationStandingChanged;
}
