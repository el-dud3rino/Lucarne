import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListChecks, RefreshCw } from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import { timeAgo } from '../lib/time.js';
import { Linkify } from './NoticeBanner.js';
import type { FamilyMember, GoogleAccountInfo, TaskList } from '../../shared/types.js';

/**
 * Settings: bring each Google account's Tasks into a Lucarne list, tagged with one person.
 * Checking off, un-checking, renaming or deleting an imported item updates Google too.
 */
export const GoogleTasksSection: React.FC<{ accounts: GoogleAccountInfo[]; onAllow: () => void }> = ({ accounts, onAllow }) => {
  const queryClient = useQueryClient();
  const { data: members = [] } = useQuery({ queryKey: ['family'], queryFn: () => apiFetch<FamilyMember[]>('/api/family') });
  const { data: lists = [] } = useQuery({ queryKey: ['lists'], queryFn: () => apiFetch<TaskList[]>('/api/lists') });

  const { data: keepStatus } = useQuery({
    queryKey: ['keep-status'],
    queryFn: () => apiFetch<{ links?: Array<{ listId: string }> }>('/api/keep/status'),
  });
  const keepLinked = new Set((keepStatus?.links ?? []).map((l) => l.listId));

  const update = useMutation({
    mutationFn: (v: { id: string; enabled?: boolean; memberId?: string | null; listId?: string; horizonDays?: number }) =>
      apiFetch<{ ok: boolean }>(`/api/settings/google/accounts/${v.id}/tasks`, {
        method: 'PUT',
        body: JSON.stringify({ enabled: v.enabled, memberId: v.memberId, listId: v.listId, horizonDays: v.horizonDays }),
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['lists'] });
    },
  });
  const syncNow = useMutation({
    mutationFn: () => apiFetch('/api/settings/google/tasks/sync', { method: 'POST' }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['settings'] });
      queryClient.invalidateQueries({ queryKey: ['lists'] });
    },
  });

  if (accounts.length === 0) return null;
  const selectCls =
    'h-10 min-h-[40px] px-3 rounded-xl bg-surface border border-stone-200 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-500';

  return (
    <div className="space-y-2" data-testid="google-tasks-section">
      <div className="flex items-center justify-between gap-2">
        <div className="text-xs font-bold uppercase tracking-wider text-stone-400 flex items-center gap-1.5">
          <ListChecks className="w-4 h-4" /> Google Tasks
        </div>
        {accounts.some((a) => a.tasksEnabled) && (
          <button
            type="button"
            onClick={() => syncNow.mutate()}
            disabled={syncNow.isPending}
            className="h-10 min-h-[40px] px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-700 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncNow.isPending ? 'animate-spin' : ''}`} /> Sync tasks now
          </button>
        )}
      </div>
      <p className="text-xs text-stone-500">
        Open tasks come into a to-do list, tagged with the person they belong to. Checking one off here checks it off in Google
        too. To-dos you add in Lucarne stay in Lucarne.
      </p>
      {accounts.map((acc) => (
        <div key={acc.id} className="p-3 rounded-2xl bg-stone-50 border border-stone-200 space-y-2.5" data-testid={`tasks-account-${acc.email}`}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-sm text-slate-800 truncate">{acc.displayName}</div>
              <div className="text-[11px] text-stone-500 truncate">
                {!acc.tasksAllowed
                  ? 'Not allowed yet'
                  : acc.tasksEnabled
                  ? `On · synced ${timeAgo(acc.tasksLastSyncedAt)}`
                  : 'Off'}
              </div>
            </div>
            {acc.tasksAllowed ? (
              <button
                type="button"
                role="switch"
                aria-checked={acc.tasksEnabled}
                aria-label={`Google Tasks for ${acc.email}`}
                onClick={() => update.mutate({ id: acc.id, enabled: !acc.tasksEnabled })}
                disabled={update.isPending}
                className={`h-10 min-h-[40px] px-4 rounded-xl text-xs font-bold shrink-0 ${
                  acc.tasksEnabled ? 'bg-emerald-600 text-white' : 'bg-surface border border-stone-300 text-stone-700'
                }`}
              >
                {acc.tasksEnabled ? 'On' : 'Turn on'}
              </button>
            ) : (
              <button
                type="button"
                onClick={onAllow}
                className="h-10 min-h-[40px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shrink-0"
              >
                Allow Google Tasks
              </button>
            )}
          </div>
          {!acc.tasksAllowed && (
            <p className="text-[11px] text-stone-500">
              This account was linked before Lucarne could read Tasks. Tap <b>Allow Google Tasks</b>, pick {acc.email}, and tick
              the Tasks box on Google's screen. Your calendars stay as they are.
            </p>
          )}
          {acc.tasksEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="flex flex-col gap-1 text-[11px] font-bold text-stone-500">
                Whose tasks
                <select
                  className={selectCls}
                  value={acc.tasksMemberId || ''}
                  onChange={(e) => update.mutate({ id: acc.id, memberId: e.target.value || null })}
                >
                  <option value="">Nobody in particular</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.emoji} {m.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-stone-500">
                Put them in
                <select
                  className={selectCls}
                  value={acc.tasksListId || ''}
                  onChange={(e) => e.target.value && update.mutate({ id: acc.id, listId: e.target.value })}
                >
                  {lists.filter((l) => !keepLinked.has(l.id) || l.id === acc.tasksListId).map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.emoji} {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[11px] font-bold text-stone-500">
                Show tasks due
                <select
                  className={selectCls}
                  value={acc.tasksHorizonDays}
                  onChange={(e) => update.mutate({ id: acc.id, horizonDays: Number(e.target.value) })}
                  data-testid="tasks-horizon"
                >
                  <option value={7}>Within 1 week</option>
                  <option value={14}>Within 2 weeks</option>
                  <option value={28}>Within 4 weeks</option>
                  <option value={0}>Any time</option>
                </select>
              </label>
            </div>
          )}
          {acc.tasksEnabled && acc.tasksHorizonDays > 0 && (
            <p className="text-[11px] text-stone-500">
              Later tasks wait in Google and appear as their due date gets close. Overdue tasks and tasks without a due date always
              show.
            </p>
          )}
          {acc.tasksEnabled && acc.tasksSyncError && (
            <div className="text-[11px] font-semibold text-rose-600 break-words select-text">
              <Linkify text={acc.tasksSyncError} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
};
