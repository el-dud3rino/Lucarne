import test from 'node:test';
import assert from 'node:assert/strict';
import { dueLabel } from '../../src/client/lib/due.js';

test('dueLabel: overdue, today, tomorrow, this week, later', () => {
  const today = new Date(2026, 11, 15, 9, 30); // Tue Dec 15 2026, local
  assert.deepEqual(dueLabel('2026-12-12', today).tone, 'overdue');
  assert.match(dueLabel('2026-12-12', today).text, /^Overdue · /);
  assert.deepEqual(dueLabel('2026-12-15', today), { text: 'Due today', tone: 'today' });
  assert.deepEqual(dueLabel('2026-12-16', today), { text: 'Due tomorrow', tone: 'soon' });
  const fri = dueLabel('2026-12-18', today);
  assert.equal(fri.tone, 'soon');
  assert.match(fri.text, /^Due Fri/);
  assert.equal(dueLabel('2026-12-22', today).tone, 'later', 'a week or more away');
  assert.equal(dueLabel('2027-01-02', today).tone, 'later');
});

test('beyondHorizon: only open tasks due after the window wait', async () => {
  const { beyondHorizon } = await import('../../src/shared/tasksHorizon.js');
  const now = new Date(2026, 11, 15, 22, 0); // Dec 15, late evening local
  assert.equal(beyondHorizon(null, 28, now), false, 'no due date always shows');
  assert.equal(beyondHorizon('2026-12-01', 7, now), false, 'overdue always shows');
  assert.equal(beyondHorizon('2026-12-22', 7, now), false, 'exactly a week out is inside');
  assert.equal(beyondHorizon('2026-12-23', 7, now), true);
  assert.equal(beyondHorizon('2027-01-12', 28, now), false);
  assert.equal(beyondHorizon('2027-01-13', 28, now), true);
  assert.equal(beyondHorizon('2027-10-01', 0, now), false, '0 = any time');
});
