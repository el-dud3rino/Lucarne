import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Palette, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import type { AppSettings } from '../../shared/types.js';

interface ThemeInfo {
  id: string;
  name?: string;
  author?: string;
  description?: string;
  mode?: 'light' | 'dark';
  preview?: { canvas?: string; surface?: string; ink?: string; accent?: string };
  builtIn: boolean;
  error?: string;
}

/** Settings: pick the household's theme. Applies on every screen right away. */
export const ThemeSection: React.FC<{ themeId: string }> = ({ themeId }) => {
  const queryClient = useQueryClient();
  const themesQuery = useQuery({ queryKey: ['themes'], queryFn: () => apiFetch<ThemeInfo[]>('/api/themes') });
  const choose = useMutation({
    mutationFn: (id: string) => apiFetch<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify({ themeId: id }) }),
    onSuccess: (s) => queryClient.setQueryData(['settings'], s),
  });
  const themes = themesQuery.data ?? [];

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
              onClick={() => choose.mutate(t.id)}
              aria-pressed={selected}
              data-testid={`theme-${t.id}`}
              className={`text-left rounded-2xl border-2 p-2 transition active:scale-[0.98] disabled:opacity-60 disabled:active:scale-100 ${
                selected ? 'border-sky-600' : 'border-stone-200 hover:border-stone-300'
              }`}
            >
              {/* A tiny picture of the theme: page, a card, a line of text, an accent button. */}
              <div className="h-16 rounded-xl p-2 flex items-end gap-1.5 border border-black/5" style={{ backgroundColor: p.canvas || '#faf8f5' }}>
                <div className="flex-1 h-full rounded-lg p-1.5 flex flex-col justify-between" style={{ backgroundColor: p.surface || '#ffffff' }}>
                  <div className="h-1.5 w-3/4 rounded-full" style={{ backgroundColor: p.ink || '#1e293b' }} />
                  <div className="h-1.5 w-1/2 rounded-full opacity-40" style={{ backgroundColor: p.ink || '#1e293b' }} />
                </div>
                <div className="w-6 h-6 rounded-lg shrink-0" style={{ backgroundColor: p.accent || '#0284c7' }} />
              </div>
              <div className="px-1 pt-2 pb-0.5 flex items-center gap-1.5">
                <span className="font-extrabold text-sm text-slate-800 truncate flex-1">{t.name || t.id}</span>
                {selected && <Check className="w-4 h-4 text-sky-600 shrink-0" />}
              </div>
              <div className="px-1 text-[11px] text-stone-500 line-clamp-2 min-h-[2.2em]">
                {t.error ? <span className="text-rose-600 font-semibold">{t.error}</span> : t.description}
              </div>
              <div className="px-1 pt-1 text-[10px] font-bold uppercase tracking-wider text-stone-400">
                {t.builtIn ? 'Built in' : `Added${t.author ? ` · ${t.author}` : ''}`}
              </div>
            </button>
          );
        })}
      </div>
      <p className="text-xs text-stone-500">
        Make your own: copy a theme folder into <code className="font-mono">data/themes/</code>, rename it, and change its colors
        (see THEMES.md). Tap Refresh to see it here.
      </p>
    </section>
  );
};
