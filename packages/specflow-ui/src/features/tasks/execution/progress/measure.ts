/**
 * How wide a Now progress block (`StepProgress` and `TaskProgress`, `block`) is: its label line and
 * its bar share this one width, so the labels align with the bar's ends.
 *
 * The workspace pane decides it, not the viewport (owner, 2026-12-02): a desktop with the
 * navigation and a detail panel open can be narrower than a tablet. While the pane
 * (`@container/app-content`) is narrower than 48rem, the width at which the Specifications list
 * shows its columns (`CollectionColumns`), the block spans the Now's content, as a stacked list row
 * does (a phone, a 768 px tablet, a narrow desktop pane). From 48rem of pane width it stops at the
 * list's Workflow column maximum (22rem, the `specification` preset of `CollectionColumns`), so a
 * wide pane never stretches it and the Now and a list row draw their bars alike. Keep the two in
 * step.
 */
export const progressBlockMeasure = 'w-full @min-[48rem]/app-content:max-w-[22rem]';
