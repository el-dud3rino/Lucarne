/** Pure helpers for the Weather page: parse Open-Meteo's forecast and format its local times. */

export interface WeatherDetail {
  current: {
    temp: number;
    feelsLike: number;
    code: number;
    humidity: number | null;
    wind: number | null;
  };
  hours: Array<{ time: string; temp: number; code: number; precipChance: number | null }>;
  days: Array<{
    date: string;
    code: number;
    hi: number;
    lo: number;
    precipChance: number | null;
    wind: number | null;
    uv: number | null;
    sunrise: string | null;
    sunset: string | null;
  }>;
}

const round = (n: number | null | undefined) => (n == null ? null : Math.round(n));

/** Hours shown in the "next hours" strip, starting with the current hour. */
export const NEXT_HOURS = 12;

/** Turns an Open-Meteo /v1/forecast response (current + hourly + daily) into what the Weather page shows. */
export function parseWeatherDetail(json: unknown): WeatherDetail {
  const d = json as {
    current?: {
      time: string;
      temperature_2m: number;
      apparent_temperature: number;
      weather_code: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
    };
    hourly?: {
      time: string[];
      temperature_2m: number[];
      weather_code: number[];
      precipitation_probability?: Array<number | null>;
    };
    daily?: {
      time: string[];
      weather_code: number[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_probability_max?: Array<number | null>;
      wind_speed_10m_max?: Array<number | null>;
      uv_index_max?: Array<number | null>;
      sunrise?: string[];
      sunset?: string[];
    };
  };
  if (!d.current || !d.daily) throw new Error('Weather unavailable');

  // Next NEXT_HOURS hours from the current hour (times are local to the forecast location).
  const nowHour = d.current.time.slice(0, 13);
  const h = d.hourly;
  const start = h ? h.time.findIndex((t) => t.slice(0, 13) >= nowHour) : -1;
  const hours = h && start >= 0
    ? h.time.slice(start, start + NEXT_HOURS).map((time, i) => ({
        time,
        temp: Math.round(h.temperature_2m[start + i]),
        code: h.weather_code[start + i] ?? 0,
        precipChance: h.precipitation_probability?.[start + i] ?? null,
      }))
    : [];

  const dl = d.daily;
  return {
    current: {
      temp: Math.round(d.current.temperature_2m),
      feelsLike: Math.round(d.current.apparent_temperature),
      code: d.current.weather_code,
      humidity: round(d.current.relative_humidity_2m),
      wind: round(d.current.wind_speed_10m),
    },
    hours,
    days: dl.time.map((date, i) => ({
      date,
      code: dl.weather_code[i] ?? 0,
      hi: Math.round(dl.temperature_2m_max[i]),
      lo: Math.round(dl.temperature_2m_min[i]),
      precipChance: dl.precipitation_probability_max?.[i] ?? null,
      wind: round(dl.wind_speed_10m_max?.[i]),
      uv: round(dl.uv_index_max?.[i]),
      sunrise: dl.sunrise?.[i] ?? null,
      sunset: dl.sunset?.[i] ?? null,
    })),
  };
}

/** "2026-12-15T07:21" -> "7:21 AM" without converting time zones (Open-Meteo times are already local). */
export function clockFromLocal(iso: string | null, withMinutes = true): string {
  if (!iso) return '—';
  const [hh, mm] = iso.slice(11, 16).split(':').map(Number);
  const h12 = hh % 12 || 12;
  const ampm = hh < 12 ? 'AM' : 'PM';
  return withMinutes ? `${h12}:${String(mm).padStart(2, '0')} ${ampm}` : `${h12} ${ampm}`;
}

export function uvLabel(uv: number | null): string {
  if (uv == null) return '—';
  if (uv <= 2) return `${uv} Low`;
  if (uv <= 5) return `${uv} Moderate`;
  if (uv <= 7) return `${uv} High`;
  return `${uv} Very high`;
}
