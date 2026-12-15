import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiFetch } from '../lib/api.js';
import type { ThemeDecoration, ThemeManifest, ThemeParticles } from '../../shared/themeValidation.js';

/**
 * Draws the active theme's decorations (theme.json "decorations") and particles ("particles")
 * in one layer over the app: above the screens, below dialogs and the photo frame, and never in
 * the way of a touch (pointer-events: none). Pictures come from the theme's own folder.
 *
 * mode: "all" = pictures and motion, "still" = pictures without motion, "off" = nothing.
 * A device that asks for reduced motion gets "still".
 */
type ThemeInfo = Partial<ThemeManifest> & { id: string; error?: string };
type Rect = { left: number; top: number; width: number; height: number };

const PHONE_QUERY = '(max-width: 767px)';
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

function useMedia(query: string): boolean {
  const [on, setOn] = React.useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  React.useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setOn(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [query]);
  return on;
}

/** Where each data-region sits on screen, kept current as the layout changes. */
function useRegionRects(regions: string[], key: string): Record<string, Rect | undefined> {
  const [rects, setRects] = React.useState<Record<string, Rect | undefined>>({});
  const wanted = regions.join(',');
  React.useEffect(() => {
    const names = wanted ? wanted.split(',') : [];
    if (names.length === 0) return;
    const measure = () => {
      const next: Record<string, Rect | undefined> = {};
      for (const name of names) {
        const el = document.querySelector(`[data-region="${name}"]`);
        const r = el?.getBoundingClientRect();
        next[name] = r && r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : undefined;
      }
      setRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const name of names) {
      const el = document.querySelector(`[data-region="${name}"]`);
      if (el) ro.observe(el);
    }
    window.addEventListener('resize', measure);
    const t = window.setTimeout(measure, 300);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.clearTimeout(t);
    };
  }, [wanted, key]);
  return rects;
}

const fileUrl = (themeId: string, file: string) => `/themes/${themeId}/${file.split('/').map(encodeURIComponent).join('/')}`;

function Decoration({ d, themeId, still }: { d: ThemeDecoration; themeId: string; still: boolean }) {
  const url = fileUrl(themeId, d.image);
  const [v, h] = d.place.includes('-') ? (d.place.split('-') as [string, string]) : [d.place, ''];
  const edge = d.place; // top | bottom | left | right | corner
  const horizontalEdge = edge === 'top' || edge === 'bottom';
  const verticalEdge = edge === 'left' || edge === 'right';

  // Outer box: position and nudge. Middle: animation. Inner: the picture (mirrored if asked).
  const outer: React.CSSProperties = { position: 'absolute', opacity: d.opacity };
  const translate: string[] = [];
  if (horizontalEdge) {
    outer[edge] = 0;
    if (d.repeat) {
      outer.left = 0;
      outer.right = 0;
      outer.height = d.size;
    } else {
      outer.left = '50%';
      translate.push('translateX(-50%)');
    }
  } else if (verticalEdge) {
    outer[edge] = 0;
    if (d.repeat) {
      outer.top = 0;
      outer.bottom = 0;
      outer.width = d.size;
    } else {
      outer.top = '50%';
      translate.push('translateY(-50%)');
    }
  } else {
    outer[v as 'top' | 'bottom'] = 0;
    outer[h as 'left' | 'right'] = 0;
  }
  if (d.shiftX || d.shiftY) translate.push(`translate(${d.shiftX}px, ${d.shiftY}px)`);
  if (translate.length) outer.transform = translate.join(' ');

  const origin = horizontalEdge ? `center ${edge}` : verticalEdge ? `${edge} center` : `${v} ${h}`;
  const animated = !still && d.animation !== 'none';
  const middle: React.CSSProperties = {
    width: '100%',
    height: '100%',
    transformOrigin: origin,
    animation: animated ? `lucarne-${d.animation} ${d.animation === 'twinkle' ? 2.4 : d.animation === 'sway' ? 6 : 5}s ease-in-out ${d.delay ?? 0}s infinite` : undefined,
  };
  const flip = d.flip === 'x' ? 'scaleX(-1)' : d.flip === 'y' ? 'scaleY(-1)' : d.flip === 'both' ? 'scale(-1, -1)' : undefined;

  if (d.repeat) {
    return (
      <div style={outer}>
        <div style={middle}>
          <div
            style={{
              width: '100%',
              height: '100%',
              transform: flip,
              backgroundImage: `url("${url}")`,
              backgroundRepeat: horizontalEdge ? 'repeat-x' : 'repeat-y',
              backgroundSize: horizontalEdge ? `auto ${d.size}px` : `${d.size}px auto`,
              backgroundPosition: horizontalEdge ? `center ${edge}` : `${edge} center`,
            }}
          />
        </div>
      </div>
    );
  }
  const imgStyle: React.CSSProperties = horizontalEdge ? { height: d.size, width: 'auto' } : { width: d.size, height: 'auto' };
  return (
    <div style={outer}>
      <div style={middle}>
        <img src={url} alt="" draggable={false} style={{ ...imgStyle, display: 'block', maxWidth: 'none', transform: flip }} />
      </div>
    </div>
  );
}

/** A small deterministic random sequence, so particles don't jump around on every render. */
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function Particles({ p, themeId }: { p: ThemeParticles; themeId: string }) {
  const items = React.useMemo(() => {
    const rnd = seeded(p.count * 97 + p.kind.length);
    return Array.from({ length: p.count }, (_, i) => ({
      i,
      x: rnd() * 100,
      y: rnd() * 100,
      scale: 0.45 + rnd() * 0.55,
      duration: p.kind === 'fireflies' ? 7 + rnd() * 8 : 14 + rnd() * 16,
      sway: 3 + rnd() * 4,
      delay: -rnd() * 30,
      image: p.images ? p.images[Math.floor(rnd() * p.images.length)] : undefined,
    }));
  }, [p.count, p.kind, p.images]);

  return (
    <>
      {items.map((it) => {
        const size = Math.max(2, Math.round(p.size * it.scale));
        if (p.kind === 'fireflies') {
          const color = p.color || '#fde68a';
          return (
            <span
              key={it.i}
              className="absolute"
              style={{ left: `${it.x}%`, top: `${it.y}%`, animation: `lucarne-wander ${it.duration}s ease-in-out ${it.delay}s infinite alternate` }}
            >
              <span
                className="block rounded-full"
                style={{
                  width: size,
                  height: size,
                  background: color,
                  boxShadow: `0 0 ${size * 2}px ${size}px color-mix(in oklab, ${color} 55%, transparent)`,
                  animation: `lucarne-glow ${3 + (it.i % 4)}s ease-in-out ${it.delay}s infinite`,
                }}
              />
            </span>
          );
        }
        const body =
          p.kind === 'falling' && it.image ? (
            <img src={fileUrl(themeId, it.image)} alt="" draggable={false} style={{ width: size, height: 'auto', display: 'block', maxWidth: 'none' }} />
          ) : (
            <span
              className="block rounded-full"
              style={{ width: size, height: size, background: p.color || '#ffffff', boxShadow: '0 0 3px rgba(15, 23, 42, 0.18)' }}
            />
          );
        return (
          <span
            key={it.i}
            className="absolute top-0"
            style={{ left: `${it.x}%`, animation: `lucarne-fall ${it.duration}s linear ${it.delay}s infinite` }}
          >
            <span className="block" style={{ animation: `lucarne-drift ${it.sway}s ease-in-out ${it.delay}s infinite alternate` }}>
              {body}
            </span>
          </span>
        );
      })}
    </>
  );
}

export const ThemeDecorations: React.FC<{ themeId: string; mode: 'all' | 'still' | 'off'; activeTab: string }> = ({ themeId, mode, activeTab }) => {
  const themesQuery = useQuery({ queryKey: ['themes'], queryFn: () => apiFetch<ThemeInfo[]>('/api/themes'), staleTime: 5 * 60_000 });
  const theme = themesQuery.data?.find((t) => t.id === themeId && !t.error);
  const phone = useMedia(PHONE_QUERY);
  const reduced = useMedia(REDUCED_QUERY);
  const still = mode === 'still' || reduced;

  const decorations = (theme?.decorations ?? []).filter((d) => (phone ? d.onPhone : true) && (!d.views || d.views.includes(activeTab)));
  const regions = [...new Set(decorations.map((d) => d.region).filter((r) => r !== 'screen'))];
  const rects = useRegionRects(regions, `${activeTab}:${phone}`);
  const particles = theme?.particles && !still && (!phone || theme.particles.onPhone) ? theme.particles : undefined;

  if (mode === 'off' || !theme || (decorations.length === 0 && !particles)) return null;

  const byRegion = new Map<string, ThemeDecoration[]>();
  for (const d of decorations) byRegion.set(d.region, [...(byRegion.get(d.region) ?? []), d]);

  return (
    <div className="lucarne-decor fixed inset-0 z-40 pointer-events-none overflow-hidden select-none" aria-hidden="true" data-testid="theme-decorations">
      {particles && <Particles p={particles} themeId={theme.id} />}
      {[...byRegion.entries()].map(([region, list]) => {
        const rect = region === 'screen' ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : rects[region];
        if (!rect) return null;
        return (
          <div
            key={region}
            data-decor-region={region}
            className="absolute"
            style={region === 'screen' ? { inset: 0 } : { left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
          >
            {list.map((d, i) => (
              <Decoration key={`${d.image}-${i}`} d={d} themeId={theme.id} still={still} />
            ))}
          </div>
        );
      })}
    </div>
  );
};
