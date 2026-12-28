import { useState } from 'react';
import type { TripOptions } from '../../../shared/types';

export function usePlanDraft(
  options: TripOptions,
  onApply: (value: TripOptions) => void,
  onClose: () => void,
) {
  const [draft, setDraft] = useState<TripOptions>({
    ...options,
    avoid: { ...options.avoid },
    amenities: { ...options.amenities },
  });

  const handleSave = () => {
    const synced: TripOptions = {
      ...draft,
      useLiveWeather: draft.weatherMode === 'realtime',
    };
    onApply(synced);
    onClose();
  };
  return { draft, setDraft, handleSave };
}
export type DraftProps = Pick<ReturnType<typeof usePlanDraft>, 'draft' | 'setDraft'>;
