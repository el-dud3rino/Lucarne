import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { HeartPulse } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import type { FamilyMember } from '../../shared/types.js';
import { NoticeBanner } from './NoticeBanner.js';

/** Settings: link each person's Google Health so meals can be logged from cook mode. */
export const GoogleHealthSection: React.FC = () => {
  const queryClient = useQueryClient();
  const { data: family = [] } = useQuery({ queryKey: ['family'], queryFn: () => apiFetch<FamilyMember[]>('/api/family') });
  const { data: links = [] } = useQuery({ queryKey: ['settings', 'health-links'], queryFn: () => apiFetch<Array<{ memberId: string; email: string }>>('/api/macros/links') });
  const [confirming, setConfirming] = useState<string | null>(null);
  const connect = useMutation({
    mutationFn: (id: string) => apiFetch<{ url: string }>(`/api/macros/auth-url?memberId=${encodeURIComponent(id)}`),
    onSuccess: ({ url }) => { window.location.href = url; },
  });
  const remove = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/macros/links/${id}`, { method: 'DELETE' }),
    onSettled: () => { setConfirming(null); queryClient.invalidateQueries({ queryKey: ['settings'] }); },
  });
  const error = connect.error ?? remove.error;

  return (
    <div className="space-y-2" data-testid="google-health-section">
      <div className="text-xs font-bold uppercase tracking-wider text-stone-400 flex items-center gap-1.5"><HeartPulse className="w-4 h-4" /> Google Health</div>
      <p className="text-xs text-stone-500">
        Log a dinner's calories and macros with “I ate this” in cook mode. Lucarne can only add meals and remove the ones it added; it can't see
        any health data. Adults only (a Google rule), and each person
        needs the Google Health app set up with their account first.
      </p>
      {error && <NoticeBanner tone="error" text={error.message} />}
      {family.filter((m) => m.role === 'parent').map((m) => {
        const link = links.find((l) => l.memberId === m.id);
        return (
          <div key={m.id} className="p-3 rounded-2xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-800 truncate">{m.emoji} {m.name}</div>
              <div className="text-[11px] text-stone-500 truncate">{link ? `Connected · ${link.email}` : 'Not connected'}</div>
            </div>
            <button
              type="button"
              aria-label={`${link ? 'Disconnect' : 'Connect'} Google Health for ${m.name}`}
              disabled={connect.isPending || remove.isPending}
              onClick={() => (!link ? connect.mutate(m.id) : confirming === m.id ? remove.mutate(m.id) : setConfirming(m.id))}
              className={`h-10 min-h-[40px] px-3.5 rounded-xl text-xs font-bold shrink-0 ${link ? 'bg-surface border border-stone-300 text-stone-700' : 'bg-sky-600 hover:bg-sky-700 text-white'}`}
            >
              {!link ? 'Connect' : confirming === m.id ? 'Confirm?' : 'Disconnect'}
            </button>
          </div>
        );
      })}
    </div>
  );
};
