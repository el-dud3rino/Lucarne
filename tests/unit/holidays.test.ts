import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, easterSunday, holidayDateProblem, holidayOn, upcomingHoliday } from '../../src/shared/holidays.js';

test('easterSunday matches the published dates', () => {
  assert.equal(easterSunday(2024), '2024-03-31');
  assert.equal(easterSunday(2025), '2025-04-20');
  assert.equal(easterSunday(2026), '2026-04-05');
  assert.equal(easterSunday(2027), '2027-03-28');
  assert.equal(easterSunday(2038), '2038-04-25');
});

test('holidayOn: fixed days, nth weekday, last weekday', () => {
  assert.equal(holidayOn('07-04', 2027), '2027-07-04');
  const thanksgiving = { month: 11, weekday: 4, nth: 4 };
  assert.equal(holidayOn(thanksgiving, 2026), '2026-11-26');
  assert.equal(holidayOn(thanksgiving, 2027), '2027-11-25');
  assert.equal(holidayOn({ month: 5, weekday: 1, nth: -1 }, 2026), '2026-05-25', 'Memorial Day');
  assert.equal(holidayOn({ month: 5, weekday: 0, nth: 2 }, 2027), '2027-05-09', "Mother's Day");
});

test('upcomingHoliday: the occurrence that has not finished yet', () => {
  const xmas = { name: 'Christmas', date: '12-25', offerDaysBefore: 21, keepDaysAfter: 0 };
  assert.deepEqual(upcomingHoliday(xmas, '2026-12-15'), { date: '2026-12-25', offerFrom: '2026-12-04', lastDay: '2026-12-25' });
  assert.equal(upcomingHoliday(xmas, '2026-12-25').date, '2026-12-25', 'still the holiday on the day');
  assert.equal(upcomingHoliday(xmas, '2026-12-26').date, '2027-12-25', 'next year after it');
  const ny = { name: 'New Year', date: '01-01', offerDaysBefore: 10, keepDaysAfter: 1 };
  assert.equal(upcomingHoliday(ny, '2026-12-30').date, '2027-01-01', 'across the year end');
  assert.equal(upcomingHoliday(ny, '2027-01-02').lastDay, '2027-01-02');
});

test('date helpers and validation', () => {
  assert.equal(addDays('2026-12-25', 7), '2027-01-01');
  assert.equal(daysBetween('2026-12-15', '2026-12-25'), 10);
  assert.equal(daysBetween('2026-03-07', '2026-03-09'), 2, 'across a DST change');
  assert.equal(holidayDateProblem('12-25'), null);
  assert.equal(holidayDateProblem('easter'), null);
  assert.equal(holidayDateProblem({ month: 11, weekday: 4, nth: 4 }), null);
  assert.ok(holidayDateProblem('13-01'));
  assert.ok(holidayDateProblem('christmas'));
  assert.ok(holidayDateProblem({ month: 11, weekday: 7, nth: 4 }));
});
