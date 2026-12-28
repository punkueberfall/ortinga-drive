import { Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { RoutePlanResponse } from '../../../shared/types';
import { useI18n } from '../../lib/i18n';
import { serverText } from '../../lib/serverTexts';

export function TripAdvisories({
  tollAdvisories: tolls,
  subscriptionAdvice,
}: Pick<RoutePlanResponse, 'tollAdvisories' | 'subscriptionAdvice'>) {
  const { t } = useI18n();
  const [expandedTollId, setExpandedTollId] = useState<string | null>(null);
  return (
    <>
      {/* AT/EU Toll, Section Toll & IG-L Advisories (tap-expandable for mobile touch) */}
      {tolls && tolls.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {tolls.map((toll) => {
              const expanded = expandedTollId === toll.id;
              return (
                <button
                  key={toll.id}
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpandedTollId(expanded ? null : toll.id)}
                  title={serverText(toll.detail)}
                  className={`inline-flex min-h-8 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                    toll.kind === 'igl'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : toll.kind === 'section-toll'
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                        : 'border-slate-700 bg-card text-slate-300'
                  } ${expanded ? 'ring-2 ring-brand/50' : ''}`}
                >
                  <span>{toll.country}</span>
                  <span>•</span>
                  <span>{serverText(toll.label)}</span>
                </button>
              );
            })}
          </div>
          {expandedTollId &&
            (() => {
              const activeToll = tolls.find((x) => x.id === expandedTollId);
              if (!activeToll) return null;
              return (
                <div className="rounded-xl border border-white/10 bg-card px-3 py-2 text-xs text-slate-200">
                  <span className="font-bold text-white">
                    {activeToll.country} · {serverText(activeToll.label)}:
                  </span>{' '}
                  {serverText(activeToll.detail)}
                </div>
              );
            })()}
        </div>
      )}

      {/* Holiday Subscription Break-Even Advice ("Lohnt sich ein 1-Monats-Abo?") */}
      {subscriptionAdvice && subscriptionAdvice.length > 0 && (
        <div className="flex items-start gap-2 rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          <div>
            <div className="font-bold text-emerald-100">
              {t('Urlaubs-Abo-Tipp', 'Holiday subscription tip')}
            </div>
            <div className="text-[11px] text-emerald-200/90">
              {serverText(subscriptionAdvice[0].summary)}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
