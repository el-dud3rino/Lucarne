import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Palette, RefreshCw, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import type { AppSettings } from '../../shared/types.js';
import { localToday, upcomingHoliday, type ThemeHoliday } from '../../shared/holidays.js';

interface ThemeInfo {
  id: string;
  name?: string;
  author?: string;
  description?: string;
  mode?: 'light' | 'dark';
  preview?: { canvas?: string; surface?: string; ink?: string; accent?: string; picture?: string };
  decorations?: unknown[];
  particles?: unknown;
  holiday?: ThemeHoliday;
  builtIn: boolean;
  error?: string;
}

/** Settings: pick the household's theme. Applies on every screen right away. */
const DECOR_MODES: Array<{ id: AppSettings['themeDecorations']; label: string }> = [
  { id: 'all', label: 'On' },
  { id: 'still', label: 'No motion' },
  { id: 'off', label: 'Off' },
];

const shortDate = (ymd: string) =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export const ThemeSection: React.FC<{ settings: AppSettings }> = ({ settings }) => {
  const themeId = settings.themeId || 'classic';
  const decorations = settings.themeDecorations || 'all';
  const today = localToday();
  const queryClient = useQueryClient();
  const themesQuery = useQuery({ queryKey: ['themes'], queryFn: () => apiFetch<ThemeInfo[]>('/api/themes') });
  const choose = useMutation({
    mutationFn: (patch: Partial<AppSettings>) => apiFetch<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
    onSuccess: (s) => queryClient.setQueryData(['settings'], s),
  });
  const themes = themesQuery.data ?? [];
  const current = themes.find((t) => t.id === themeId);
  const decorated = (t?: ThemeInfo) => Boolean(t && ((t.decorations?.length ?? 0) > 0 || t.particles));

  return (
    <section className="bg-surface rounded-3xl border border-stone-200 p-5 space-y-4 shadow-2xs" data-testid="theme-section">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-extrabold text-slate-800 flex items-center gap-2">
          <Palette className="w-5 h-5 text-violet-500" />
          Theme
        </h3>
        <button
          type="button"
          onClick={() => themesQuery.refetch()}
          className="h-10 min-h-[40px] px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold flex items-center gap-1.5"
          title="Look for themes added to data/themes"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${themesQuery.isFetching ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        {themes.map((t) => {
          const selected = t.id === themeId;
          const p = t.preview ?? {};
          return (
            <button
              key={t.id}
              type="button"
              disabled={Boolean(t.error) || choose.isPending}
              onClick={() => choose.mutate({ themeId: t.id })}
              aria-pressed={selected}
              data-testid={`theme-${t.id}`}
              className={`text-left rounded-2xl border-2 p-2 transition active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100 ${
                selected ? 'border-sky-600' : 'border-stone-200 hover:border-stone-300'
              }`}
            >
              {/* A tiny picture of the theme: page, a card, a line of text, an accent button. */}
              <div className="relative h-16 rounded-xl p-2 flex items-end gap-1.5 border border-black/5 overflow-hidden" style={{ backgroundColor: p.canvas || '#faf8f5' }}>
                {p.picture && !t.error && (
                  <img src={`/themes/${t.id}/${p.picture}`} alt="" className="absolute right-8 -top-1 h-14 w-auto pointer-events-none" draggable={false} />
                )}
                <div className="flex-1 h-full rounded-lg p-1.5 flex flex-col justify-between" style={{ backgroundColor: p.surface || '#ffffff' }}>
                  <div className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: p.ink || '#1e293b' }} />
                  <div className="h-1.5 w-1/2 rounded-full opacity-40" style={{ backgroundColor: p.ink || '#1e293b' }} />
                </div>
                <div className="w-6 h-6 rounded-lg shrink-0" style={{ backgroundColor: p.accent || '#0284c7' }} />
              </div>
              <div className="px-1 pt-2 pb-0.5 flex items-center gap-1.5">
                <span className="font-extrabold text-sm text-slate-800 truncate flex-1">{t.name || t.id}</span>
                {decorated(t) && <Sparkles className="w-3.5 h-3.5 text-amber-500 shrink-0" aria-label="Has decorations" />}
                {selected && <Check className="w-4 h-4 text-sky-600 shrink-0" />}
              </div>
              <div className="px-1 text-[11px] text-stone-500 line-clamp-2 min-h-[2.2em]">
                {t.error ? <span className="text-rose-600 font-semibold">{t.error}</span> : t.description}
              </div>
              <div className="px-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                {t.builtIn ? 'Built in' : `Added${t.author ? ` · ${t.author}` : ''}`}
                {t.holiday && !t.error && (
                  <span className="text-amber-600"> · {t.holiday.name}, {shortDate(upcomingHoliday(t.holiday, today).date)}</span>
                )}
              </div>
            </button>
          );
        })}
      </div>
      {decorated(current) && (
        <div className="flex flex-wrap items-center gap-3" data-testid="theme-decorations-mode">
          <span className="text-sm font-bold text-slate-700 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-500" /> Decorations
          </span>
          <div className="flex rounded-xl bg-stone-100 p-1 gap-1">
            {DECOR_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => choose.mutate({ themeDecorations: m.id })}
                aria-pressed={decorations === m.id}
                className={`h-9 px-3 rounded-lg text-xs font-bold ${decorations === m.id ? 'bg-surface text-slate-800 shadow-2xs' : 'text-stone-500 hover:text-stone-700'}`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-stone-500">Pictures and effects never block a tap. "No motion" keeps them still.</span>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm" data-testid="holiday-offers">
        <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            className="w-5 h-5 accent-sky-600"
            checked={settings.holidayOffers !== false}
            onChange={(e) => choose.mutate({ holidayOffers: e.target.checked })}
          />
          Offer holiday themes on Home ahead of each holiday
        </label>
        {(settings.holidayNeverAsk?.length ?? 0) > 0 && (
          <button
            type="button"
            onClick={() => choose.mutate({ holidayNeverAsk: [] })}
            className="text-xs font-bold text-sky-700 hover:underline"
          >
            Ask again about {settings.holidayNeverAsk.length === 1 ? '1 theme' : `${settings.holidayNeverAsk.length} themes`} you said no to
          </button>
        )}
        {current?.holiday && settings.themeBeforeHoliday && settings.holidayRevertAfter && (
          <span className="text-xs text-stone-500">
            Switches back to {themes.find((t) => t.id === settings.themeBeforeHoliday)?.name || settings.themeBeforeHoliday} after{' '}
            {shortDate(settings.holidayRevertAfter)}.
          </span>
        )}
      </div>
      <p className="text-xs text-stone-500">
        Make your own: copy a theme folder into <code className="font-mono">data/themes/</code>, rename it, and change its colors
        (see THEMES.md). Tap Refresh to see it here.
      </p>
    </section>
  );
};
