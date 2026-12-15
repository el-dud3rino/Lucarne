import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Droplets, Sunrise, Sunset, Thermometer, Umbrella, Wind } from 'lucide-react';
import { weatherVisual } from '../lib/weather.js';
import { clockFromLocal, parseWeatherDetail, uvLabel, type WeatherDetail } from '../lib/weatherDetail.js';
import type { AppSettings } from '../../shared/types.js';

/** Days shown after today in the outlook. */
export const OUTLOOK_DAYS = 5;


const cacheKey = (lat: number, lon: number, unit: string) => `lucarne.weatherDetail.${lat.toFixed(2)},${lon.toFixed(2)},${unit}`;

function readCache(lat: number, lon: number, unit: string): { data: WeatherDetail; at: number } | undefined {
  try {
    const raw = localStorage.getItem(cacheKey(lat, lon, unit));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as { at: number; data: WeatherDetail };
    if (!parsed?.data?.days || Date.now() - parsed.at > 3 * 86_400_000) return undefined;
    return parsed;
  } catch {
    return undefined;
  }
}

/** Current conditions, the rest of today hour by hour, and a 5-day outlook (Open-Meteo, no API key). */
export function useWeatherDetail(lat: number, lon: number, unit: 'F' | 'C') {
  const cached = readCache(lat, lon, unit);
  return useQuery({
    queryKey: ['weather-detail', lat, lon, unit],
    initialData: cached?.data,
    initialDataUpdatedAt: cached?.at,
    queryFn: async (): Promise<WeatherDetail> => {
      const tempUnit = unit === 'F' ? 'fahrenheit' : 'celsius';
      const windUnit = unit === 'F' ? 'mph' : 'kmh';
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
        `&current=temperature_2m,apparent_temperature,weather_code,relative_humidity_2m,wind_speed_10m` +
        `&hourly=temperature_2m,weather_code,precipitation_probability` +
        `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max,uv_index_max,sunrise,sunset` +
        `&temperature_unit=${tempUnit}&wind_speed_unit=${windUnit}&timezone=auto&forecast_days=${OUTLOOK_DAYS + 1}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Weather unavailable');
      const data = parseWeatherDetail(await res.json());
      try {
        localStorage.setItem(cacheKey(lat, lon, unit), JSON.stringify({ at: Date.now(), data }));
      } catch {
        // storage full / blocked: not important
      }
      return data;
    },
    staleTime: 15 * 60 * 1000,
    refetchInterval: 30 * 60 * 1000,
    retry: 2,
  });
}

function dayName(date: string, index: number): string {
  if (index === 1) return 'Tomorrow';
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { weekday: 'long' });
}

function shortDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const Stat: React.FC<{ icon: React.ReactNode; label: string; value: string }> = ({ icon, label, value }) => (
  <div className="flex items-center gap-2.5 rounded-2xl bg-surface/70 px-3.5 py-2.5 min-w-0">
    <span className="text-sky-600 shrink-0">{icon}</span>
    <span className="min-w-0">
      <span className="block text-[11px] font-bold uppercase tracking-wider text-stone-500">{label}</span>
      <span className="block font-extrabold text-slate-800 truncate">{value}</span>
    </span>
  </div>
);

export const WeatherView: React.FC<{ settings: AppSettings; onBack: () => void }> = ({ settings, onBack }) => {
  const unit = settings.weatherUnit;
  const windUnit = unit === 'F' ? 'mph' : 'km/h';
  const { data, isError, dataUpdatedAt } = useWeatherDetail(settings.weatherLat, settings.weatherLon, unit);

  const header = (
    <div className="flex items-center gap-3 shrink-0">
      <button
        type="button"
        onClick={onBack}
        className="h-11 min-h-[44px] px-3.5 rounded-xl bg-surface border border-stone-200 hover:bg-stone-50 text-slate-700 text-sm font-bold flex items-center gap-1.5 active:scale-95 transition"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <div className="min-w-0">
        <h2 className="text-xl md:text-2xl font-black text-slate-900 truncate">Weather</h2>
        <div className="text-xs font-bold text-stone-500 truncate">{settings.weatherLocationName}</div>
      </div>
    </div>
  );

  if (!data) {
    return (
      <div className="h-full flex flex-col gap-4" data-testid="weather-view">
        {header}
        <div className="flex-1 flex items-center justify-center text-stone-500 font-semibold">
          {isError ? "Couldn't load the weather. Check the internet connection." : 'Loading the forecast…'}
        </div>
      </div>
    );
  }

  const today = data.days[0];
  const now = weatherVisual(data.current.code);
  const outlook = data.days.slice(1, OUTLOOK_DAYS + 1);
  const stale = isError && dataUpdatedAt ? new Date(dataUpdatedAt) : null;

  return (
    <div className="h-full overflow-y-auto flex flex-col gap-4 md:gap-5" data-testid="weather-view">
      {header}
      {stale && (
        <div className="shrink-0 rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2 text-sm font-semibold text-amber-800">
          Offline · showing the forecast from {stale.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
        </div>
      )}

      {/* Today */}
      <section className="shrink-0 rounded-3xl bg-gradient-to-br from-sky-100 via-sky-50 to-amber-50 border border-sky-100 p-4 md:p-6" data-testid="weather-today">
        <div className="text-xs font-bold uppercase tracking-wider text-sky-700">Today</div>
        <div className="mt-2 flex flex-col lg:flex-row gap-5 lg:gap-8">
          <div className="flex items-center gap-4 md:gap-6 shrink-0">
            <now.Icon className={`w-20 h-20 md:w-28 md:h-28 ${now.color}`} aria-hidden />
            <div>
              <div className="text-6xl md:text-7xl font-black text-slate-900 leading-none">{data.current.temp}°</div>
              <div className="mt-1.5 text-lg md:text-xl font-extrabold text-slate-700">{now.label}</div>
              {today && (
                <div className="text-sm font-bold text-stone-500">
                  High {today.hi}° · Low {today.lo}° · Feels like {data.current.feelsLike}°
                </div>
              )}
            </div>
          </div>
          <div className="flex-1 grid grid-cols-2 xl:grid-cols-3 gap-2.5 content-center">
            <Stat icon={<Umbrella className="w-5 h-5" />} label="Rain chance" value={today?.precipChance != null ? `${today.precipChance}%` : '—'} />
            <Stat icon={<Wind className="w-5 h-5" />} label="Wind" value={data.current.wind != null ? `${data.current.wind} ${windUnit}` : '—'} />
            <Stat icon={<Droplets className="w-5 h-5" />} label="Humidity" value={data.current.humidity != null ? `${data.current.humidity}%` : '—'} />
            <Stat icon={<Thermometer className="w-5 h-5" />} label="UV index" value={uvLabel(today?.uv ?? null)} />
            <Stat icon={<Sunrise className="w-5 h-5" />} label="Sunrise" value={clockFromLocal(today?.sunrise ?? null)} />
            <Stat icon={<Sunset className="w-5 h-5" />} label="Sunset" value={clockFromLocal(today?.sunset ?? null)} />
          </div>
        </div>

        {data.hours.length > 0 && (
          <div className="mt-5 flex gap-2 overflow-x-auto pb-1" aria-label="Next 12 hours">
            {data.hours.map((h, i) => {
              const v = weatherVisual(h.code);
              return (
                <div key={h.time} className="w-[72px] shrink-0 rounded-2xl bg-surface/70 py-2.5 flex flex-col items-center gap-1">
                  <span className="text-xs font-bold text-stone-500">{i === 0 ? 'Now' : clockFromLocal(h.time, false)}</span>
                  <v.Icon className={`w-6 h-6 ${v.color}`} aria-label={v.label} />
                  <span className="font-extrabold text-slate-800">{h.temp}°</span>
                  <span className="text-[11px] font-bold text-sky-600 h-4">{h.precipChance != null && h.precipChance >= 20 ? `${h.precipChance}%` : ''}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Next 5 days */}
      <section className="shrink-0" data-testid="weather-outlook">
        <h3 className="text-sm font-extrabold uppercase tracking-wider text-stone-500 mb-2.5">Next {outlook.length} days</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {outlook.map((day, i) => {
            const v = weatherVisual(day.code);
            return (
              <div key={day.date} className="rounded-3xl bg-surface border border-stone-200/90 shadow-2xs p-4 flex lg:flex-col items-center lg:items-stretch gap-3 lg:gap-2">
                <div className="min-w-0 w-[5.75rem] shrink-0 lg:w-auto">
                  <div className="font-extrabold text-slate-800">{dayName(day.date, i + 1)}</div>
                  <div className="text-xs font-bold text-stone-400">{shortDate(day.date)}</div>
                </div>
                <div className="flex items-center gap-2.5 flex-1 lg:flex-none min-w-0">
                  <v.Icon className={`w-10 h-10 shrink-0 ${v.color}`} aria-hidden />
                  <div>
                    <div className="text-2xl font-black text-slate-900 leading-none">
                      {day.hi}°<span className="text-lg text-stone-400 font-bold">/{day.lo}°</span>
                    </div>
                    <div className="text-sm font-bold text-slate-600">{v.label}</div>
                  </div>
                </div>
                <div className="flex lg:flex-col gap-x-3 gap-y-1 text-xs font-bold text-stone-500 shrink-0">
                  <span className="flex items-center gap-1">
                    <Umbrella className="w-3.5 h-3.5 text-sky-500" /> {day.precipChance != null ? `${day.precipChance}%` : '—'}
                  </span>
                  <span className="flex items-center gap-1">
                    <Wind className="w-3.5 h-3.5 text-sky-500" /> {day.wind != null ? `${day.wind} ${windUnit}` : '—'}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
