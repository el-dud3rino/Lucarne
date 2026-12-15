import test from 'node:test';
import assert from 'node:assert/strict';
import { clockFromLocal, NEXT_HOURS, parseWeatherDetail, uvLabel } from '../../src/client/lib/weatherDetail.js';

const hours = Array.from({ length: 48 }, (_, i) => {
  const day = i < 24 ? '15' : '16';
  return `2026-12-${day}T${String(i % 24).padStart(2, '0')}:00`;
});

const sample = {
  current: {
    time: '2026-12-15T09:15',
    temperature_2m: 23.4,
    apparent_temperature: 13.6,
    weather_code: 0,
    relative_humidity_2m: 58,
    wind_speed_10m: 4.6,
  },
  hourly: {
    time: hours,
    temperature_2m: hours.map((_, i) => i + 0.4),
    weather_code: hours.map(() => 3),
    precipitation_probability: hours.map((_, i) => (i === 10 ? 40 : null)),
  },
  daily: {
    time: ['2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'],
    weather_code: [0, 3, 3, 61, 3, 71],
    temperature_2m_max: [55.4, 41.2, 48, 43, 52, 53],
    temperature_2m_min: [22.5, 24, 24, 32, 38, 40],
    precipitation_probability_max: [3, 3, 1, 80, 0, null],
    wind_speed_10m_max: [8.2, 20, 18, 14, 6, 6],
    uv_index_max: [2.6, 2, 2, 1, 2, 2],
    sunrise: ['2026-12-15T07:13', '2026-12-16T07:14', '', '', '', ''],
    sunset: ['2026-12-15T16:36', '2026-12-16T16:36', '', '', '', ''],
  },
};

test('parseWeatherDetail: current conditions are rounded', () => {
  const w = parseWeatherDetail(sample);
  assert.deepEqual(w.current, { temp: 23, feelsLike: 14, code: 0, humidity: 58, wind: 5 });
});

test('parseWeatherDetail: the hour strip starts at the current hour and runs NEXT_HOURS', () => {
  const w = parseWeatherDetail(sample);
  assert.equal(w.hours.length, NEXT_HOURS);
  assert.equal(w.hours[0].time, '2026-12-15T09:00', 'starts with the hour that contains "now" (09:15)');
  assert.equal(w.hours[0].temp, 9);
  assert.equal(w.hours[1].precipChance, 40);
  assert.equal(w.hours.at(-1)!.time, '2026-12-15T20:00');
});

test('parseWeatherDetail: hours can run past midnight into tomorrow', () => {
  const w = parseWeatherDetail({ ...sample, current: { ...sample.current, time: '2026-12-15T20:00' } });
  assert.equal(w.hours.length, NEXT_HOURS);
  assert.equal(w.hours.at(-1)!.time, '2026-12-16T07:00');
});

test('parseWeatherDetail: no hour strip when the hourly data is all in the past', () => {
  const w = parseWeatherDetail({ ...sample, current: { ...sample.current, time: '2026-12-17T09:00' } });
  assert.deepEqual(w.hours, []);
});

test('parseWeatherDetail: today plus five days, with missing values as null', () => {
  const w = parseWeatherDetail(sample);
  assert.equal(w.days.length, 6);
  assert.deepEqual(w.days[0], {
    date: '2026-12-15',
    code: 0,
    hi: 55,
    lo: 23,
    precipChance: 3,
    wind: 8,
    uv: 3,
    sunrise: '2026-12-15T07:13',
    sunset: '2026-12-15T16:36',
  });
  assert.equal(w.days[5].precipChance, null);
});

test('parseWeatherDetail: rejects a response without current or daily data', () => {
  assert.throws(() => parseWeatherDetail({ daily: sample.daily }), /Weather unavailable/);
  assert.throws(() => parseWeatherDetail({ current: sample.current }), /Weather unavailable/);
});

test('clockFromLocal reads the local time as written (no time zone shift)', () => {
  assert.equal(clockFromLocal('2026-12-15T07:13'), '7:13 AM');
  assert.equal(clockFromLocal('2026-12-15T16:36'), '4:36 PM');
  assert.equal(clockFromLocal('2026-12-15T00:00', false), '12 AM');
  assert.equal(clockFromLocal('2026-12-15T12:00', false), '12 PM');
  assert.equal(clockFromLocal(null), '—');
});

test('uvLabel', () => {
  assert.equal(uvLabel(2), '2 Low');
  assert.equal(uvLabel(5), '5 Moderate');
  assert.equal(uvLabel(7), '7 High');
  assert.equal(uvLabel(9), '9 Very high');
  assert.equal(uvLabel(null), '—');
});
