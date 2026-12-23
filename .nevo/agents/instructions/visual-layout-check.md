Use this check on every rendered image before it is reported as correct or shown to the owner. Passing tests and a contract that matches do not replace it.

### Prepare images worth judging

- Render the composed screen again after the last change; never reuse an older image. Open and look at every image that will be shown.
- Use realistic data: the names, options and lengths the product really returns, including the longest ones. Missing or invented values hide layout defects.
- Render the widths where the layout changes, not only one desktop and one phone width, and both languages when label lengths differ.

### Measure, then judge

Take the numbers from the rendered elements (their rectangles) or from the image; divide image distances by its pixel scale. Measure what is visible: text to text or text to border. Padding of a borderless control adds to the visible space even though no gap is set.

1. **Blocks.** Space inside a block is clearly smaller than the space to the next block. A heading is closer to its own content than to what is above it. Equal distances on both sides are a defect: nobody can tell what belongs together.
2. **One rhythm.** The same relation has the same distance everywhere on the screen and on sibling screens. List the distinct distances; each needs a reason.
3. **Edges.** Labels, values, statuses and actions of a list each start or end on one edge. An edge that misses another by a few pixels is a defect; align it or make the difference deliberate.
4. **Wrapping.** Nothing wraps while the line would fit without unnecessary padding. When a group does not fit, change the layout of the whole group (for example one item per line with aligned values) instead of leaving the last item alone on a second line.
5. **Touch.** A larger touch target comes from the hit area where the design system offers it; it must not push related lines apart.
6. **Siblings.** Compare screens that use the same component side by side. A difference needs a reason from the available width or the task.

### Fix and repeat

Fix the cause in the owning component, then render all affected images again and repeat the check from the start: a fix often moves the problem. Where a rule can be asserted cheaply (one line or one item per line, one shared edge), add it to an existing story of the component.

Report what was measured and which defects were found and fixed. Do not present an image with a known defect as finished.
