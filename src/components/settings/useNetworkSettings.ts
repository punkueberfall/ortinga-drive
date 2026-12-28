import type { SettingsModalProps } from './types';

import { localized } from '../../lib/i18n';
import type { ChargingCard, NetworkPreference } from '../../../shared/types';

export function useNetworkSettings({
  options,
  onUpdateOptions,
}: Pick<SettingsModalProps, 'options' | 'onUpdateOptions'>) {
  const setNetworkPref = (networkId: string, pref: NetworkPreference) => {
    onUpdateOptions({
      ...options,
      networkPreferences: {
        ...options.networkPreferences,
        [networkId]: pref,
      },
    });
  };

  const updateCard = (id: string, patch: Partial<ChargingCard>) => {
    onUpdateOptions({
      ...options,
      chargingCards: (options.chargingCards ?? []).map((c) =>
        c.id === id ? { ...c, ...patch } : c,
      ),
    });
  };

  const addCustomCard = () => {
    const custom: ChargingCard = {
      id: `custom-${Date.now()}`,
      name: localized('Meine Ladekarte', 'My charging card'),
      enabled: true,
      color: '#6ed684',
      partnerNetworkIds: [],
      billingMode: 'kwh',
      ownRateEur: 0.52,
      notes: localized(
        'Gilt überall (eigenes Tarif-Profil)',
        'Applies everywhere (own tariff profile)',
      ),
    };
    onUpdateOptions({
      ...options,
      chargingCards: [...(options.chargingCards ?? []), custom],
    });
  };

  const deleteCard = (id: string) => {
    onUpdateOptions({
      ...options,
      chargingCards: (options.chargingCards ?? []).filter((c) => c.id !== id),
    });
  };

  return { setNetworkPref, updateCard, addCustomCard, deleteCard };
}
