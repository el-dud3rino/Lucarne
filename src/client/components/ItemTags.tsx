import { personBg, personInk } from '../lib/personColors.js';
import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';
import { dueLabel, type DueTone } from '../lib/due.js';
import type { FamilyMember, ListItem } from '../../shared/types.js';

const TONE: Record<DueTone, string> = {
  overdue: 'bg-rose-100 text-rose-700',
  today: 'bg-amber-100 text-amber-800',
  soon: 'bg-sky-50 text-sky-700',
  later: 'bg-stone-100 text-stone-500',
};

/** Due date and whose it is, for to-do items (Google Tasks bring both). */
export const ItemTags: React.FC<{ item: ListItem; compact?: boolean; show?: 'due' | 'member' | 'both' }> = ({
  item,
  compact,
  show = 'both',
}) => {
  const { data: members = [] } = useQuery({ queryKey: ['family'], queryFn: () => apiFetch<FamilyMember[]>('/api/family') });
  const member = show !== 'due' && item.addedByMemberId ? members.find((m) => m.id === item.addedByMemberId) : undefined;
  const due = show !== 'member' && item.dueDate && !item.checked ? dueLabel(item.dueDate) : null;
  if (!due && !member) return null;
  return (
    <span className={`flex items-center gap-1 ${show === 'due' ? '' : 'shrink-0'}`} data-testid="item-tags">
      {due && (
        <span className={`rounded-full font-bold whitespace-nowrap ${compact ? 'text-[10px] px-1.5 py-0.5' : 'text-xs px-2 py-0.5'} ${TONE[due.tone]}`}>
          {due.text}
        </span>
      )}
      {member &&
        (compact ? (
          <span
            title={member.name}
            aria-label={member.name}
            className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-extrabold"
            style={{ backgroundColor: personBg(member.colorBg), color: personInk(member.colorText) }}
          >
            {member.initial || member.name[0]}
          </span>
        ) : (
          <span
            className="text-xs font-bold rounded-full px-2 py-0.5 whitespace-nowrap"
            style={{ backgroundColor: personBg(member.colorBg), color: personInk(member.colorText) }}
          >
            {member.name}
          </span>
        ))}
    </span>
  );
};
