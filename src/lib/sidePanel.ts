/** Whether the panel stands beside the map. Same condition as the `lg` variant in index.css. */
export const hasSidePanel = () =>
  matchMedia(
    '(min-width: 1024px), (min-width: 640px) and (max-height: 600px) and (orientation: landscape)',
  ).matches;
