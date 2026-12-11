// Product data the preview pages draw on: the steps of a real workflow, read from its definition.
import { workflowChain } from '../../artwork/common.mjs';

/** The steps of a product workflow, read from its definition, plus its terminal. */
export function workflowSteps(context, id) {
  const chain = workflowChain(context.product.workflows[id]);

  return [...chain.steps.map((step) => step.title), 'Completed'];
}
