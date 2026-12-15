import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, X } from 'lucide-react';
import { apiFetch } from '../lib/api.js';

interface HolidayOffer {
  themeId: string;
  themeName: string;
  holidayName: string;
  date: string;
  daysUntil: number;
  returnTo: string;
  returnToName: string;
}

function when(days: number): string {
  if (days < 0) return 'is here';
  if (days === 0) return 'is today';
  if (days === 1) return 'is tomorrow';
  if (days < 14) return `is in ${days} days`;
  return `is in ${Math.round(days / 7)} weeks`;
}

/**
 * Home: "Christmas is in 3 weeks. Switch to the Christmas theme?" with Switch, Not this year and
 * Don't ask again. The server decides when to offer (theme.json "holiday") and switches back to
 * the everyday theme after the holiday.
 */
export const HolidayThemeOffer: React.FC = () => {
  const queryClient = useQueryClient();
  // Under 'settings' so it refreshes whenever settings change on any screen.
  const offerQuery = useQuery({
    queryKey: ['settings', 'holiday-offer'],
    queryFn: () => apiFetch<HolidayOffer | null>('/api/themes/holiday-offer'),
    refetchInterval: 60 * 60 * 1000,
  });
  const answer = useMutation({
    mutationFn: (action: 'accept' | 'dismiss' | 'never') =>
      apiFetch('/api/themes/holiday-offer', {
        method: 'POST',
        body: JSON.stringify({ action, themeId: offer?.themeId, date: offer?.date }),
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  const offer = offerQuery.data;
  if (!offer) return null;

  return (
    <div
      className="fixed z-[45] left-1/2 -translate-x-1/2 bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-6 w-[min(820px,calc(100vw-1.5rem))] bg-surface rounded-2xl border border-stone-200 shadow-lg p-4 flex flex-col sm:flex-row sm:items-center gap-3"
      role="dialog"
      aria-label={`${offer.holidayName} theme`}
      data-testid="holiday-offer"
    >
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span className="w-10 h-10 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
          <Sparkles className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <div className="font-extrabold text-slate-800">
            {offer.holidayName} {when(offer.daysUntil)}. Switch to the {offer.themeName} theme?
          </div>
          <div className="text-xs text-stone-500">Lucarne switches back to {offer.returnToName} after the holiday.</div>
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0 flex-wrap whitespace-nowrap">
        <button
          type="button"
          disabled={answer.isPending}
          onClick={() => answer.mutate('accept')}
          className="h-11 px-4 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-bold"
          data-testid="holiday-offer-accept"
        >
          Switch
        </button>
        <button
          type="button"
          disabled={answer.isPending}
          onClick={() => answer.mutate('dismiss')}
          className="h-11 px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-sm font-bold"
          data-testid="holiday-offer-dismiss"
        >
          Not this year
        </button>
        <button
          type="button"
          disabled={answer.isPending}
          onClick={() => answer.mutate('never')}
          className="h-11 px-3 rounded-xl text-stone-500 hover:text-stone-700 hover:bg-stone-100 text-sm font-bold flex items-center gap-1"
          data-testid="holiday-offer-never"
        >
          <X className="w-4 h-4" /> Don't ask again
        </button>
      </div>
    </div>
  );
};
