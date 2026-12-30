/** The next action of finished work: one rule for every place that names it. */
export { ClosingProgress } from './ClosingProgress';
export { NextLine } from './NextLine';
export { NextActionButton, NextStepButton, type ClosingCommands } from './NextStepButton';
export {
  useIsWorkFinished,
  useMergesThroughRequests,
  useNextAction,
  type NextOfBranch,
} from './useNextAction';
export { closingAction, isClosingStopped, mainNotLevelHelp } from './closing';
export { RefusedCloseAction, RefusedCloseStatus } from './RefusedClose';
export type { NextAction, NextKind, NextStep } from './action';
