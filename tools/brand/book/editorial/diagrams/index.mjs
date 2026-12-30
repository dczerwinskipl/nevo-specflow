// Diagram modules for the brand book. Each returns { width, height, html } (plus `title` for the
// book figures): a self-contained fragment with inline styles, light or dark by `theme`.
export { architectureDiagram, architectureSize } from './architecture.mjs';
export { processDocumentation, processDocumentationSize } from './process-doc.mjs';
export { processSlide } from './process-slide.mjs';
export { workflowRange, workflowRangeSlide } from './range.mjs';
export { businessProcessExample } from './business.mjs';
