import React from 'react';
import { Car } from 'lucide-react';
import { formatTimeShort } from '../lib/dates.js';
import { formatDrive } from '../../shared/driveTime.js';
import type { CalendarEvent, FamilyMember } from '../../shared/types.js';

/**
 * "Mom driving · 25 min · leave 3:05 PM" under an event (Calendar and Home cards).
 * Shows nothing when the event has no drive time and no driver.
 */
export const DriveLine: React.FC<{
  event: Pick<CalendarEvent, 'startIso' | 'travelMinutes' | 'driverMemberId'>;
  members: FamilyMember[];
  className?: string;
}> = ({ event, members, className = '' }) => {
  const minutes = event.travelMinutes ?? 0;
  const driver = event.driverMemberId ? members.find((m) => m.id === event.driverMemberId) : undefined;
  if (!driver && minutes <= 0) return null;
  const leave = minutes > 0 ? formatTimeShort(new Date(Date.parse(event.startIso) - minutes * 60_000).toISOString()) : null;
  return (
    <div className={`text-xs opacity-80 flex items-center gap-1 font-semibold ${className}`} data-testid="drive-line">
      <Car className="w-3 h-3 shrink-0" />
      <span className="truncate">
        {driver ? `${driver.name} driving` : 'Drive'}
        {minutes > 0 ? ` · ${formatDrive(minutes)} · leave ${leave}` : ''}
      </span>
    </div>
  );
};
