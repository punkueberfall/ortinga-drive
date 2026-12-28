import { useSyncExternalStore } from 'react';

/** Same condition as the `lg` variant in index.css. */
const sidePanelQuery =
  '(min-width: 1024px), (min-width: 640px) and (max-height: 600px) and (orientation: landscape)';

export const hasSidePanel = () => matchMedia(sidePanelQuery).matches;

function subscribe(onChange: () => void) {
  const media = matchMedia(sidePanelQuery);
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

export const useHasSidePanel = () => useSyncExternalStore(subscribe, hasSidePanel);
