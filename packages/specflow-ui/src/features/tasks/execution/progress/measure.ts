/**
 * How wide a Now progress block (`StepProgress` and `TaskProgress`, `block`) is. Below the wide
 * breakpoint (768 px, `compactViewportMaxWidth`) it spans the Now's content, as a narrow list row
 * does. From it, its label line and full-width bar stop at the Specifications list's Workflow column
 * maximum (22rem, the `specification` preset of `CollectionColumns`), so a wide Overview never
 * stretches them and the Now and a list row draw their bars alike. Keep the two in step.
 */
export const progressBlockMeasure = 'w-full md:max-w-[22rem]';
