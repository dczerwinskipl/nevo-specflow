/** The changes of one note with a dialog of their own (`NoteActionDialog`). */
export type NoteDialogActionKind = 'resolve' | 'reject' | 'reopen' | 'retarget';

/** What the owner can do with a note: those, plan or postpone it, and bring it back to attention. */
export type NoteActionKind = NoteDialogActionKind | 'plan' | 'postpone' | 'bring-back';

/** A decision request's own actions (#328 S2): Decide / Change decision, Ask for my decision, the repair. */
export type DecisionActionKind = 'decide' | 'escalate' | 'carry-out';
