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
