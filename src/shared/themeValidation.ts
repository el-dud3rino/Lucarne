/**
 * Rules for theme folders (themes/<id>/ and data/themes/<id>/). Shared by the server and
 * `npm run theme:check`, so a theme that passes the check is one Lucarne will load.
 *
 * A theme is CSS only: no scripts, and nothing loaded from the internet (fonts and images
 * must sit in the theme's own folder and be referenced with relative url()s).
 */

import { holidayDateProblem, type ThemeHoliday } from './holidays.js';

export interface ThemeManifest {
  id: string;
  name: string;
  author?: string;
  description?: string;
  mode: 'light' | 'dark';
  /** Colors for the picker's preview card. */
  preview?: { canvas?: string; surface?: string; ink?: string; accent?: string; picture?: string };
  /** Pictures Lucarne lays over the screen (lights, wreaths, vines...). They never block touches. */
  decorations?: ThemeDecoration[];
  /** Something gently falling or drifting across the screen (snow, leaves, fireflies). */
  particles?: ThemeParticles;
  /** A holiday theme: offered on Home ahead of the date, and switched back afterwards. */
  holiday?: ThemeHoliday;
  /** Lucarne theme format version (1). */
  version?: number;
}

export const DECORATION_REGIONS = ['screen', 'header', 'sidebar', 'main'] as const;
export const DECORATION_PLACES = ['top', 'bottom', 'left', 'right', 'top-left', 'top-right', 'bottom-left', 'bottom-right'] as const;
export const DECORATION_ANIMATIONS = ['none', 'sway', 'twinkle', 'float'] as const;
export const PARTICLE_KINDS = ['snow', 'fireflies', 'falling'] as const;
export const MAX_DECORATIONS = 24;
export const MAX_PARTICLES = 60;

export interface ThemeDecoration {
  /** A picture in the theme folder, e.g. "images/wreath.svg". */
  image: string;
  /** Which part of the screen it hangs on (default: the whole screen). */
  region: (typeof DECORATION_REGIONS)[number];
  /** Edge or corner of that region. */
  place: (typeof DECORATION_PLACES)[number];
  /** Pixels: the height for top/bottom, the width for left/right and corners. */
  size: number;
  /** Repeat the picture along its edge (a string of lights). top/bottom/left/right only. */
  repeat: boolean;
  /** Nudge in pixels; negative values let it hang partly off the edge. */
  shiftX: number;
  shiftY: number;
  /** Mirror the picture, e.g. to reuse one corner vine in the opposite corner. */
  flip?: 'x' | 'y' | 'both';
  animation: (typeof DECORATION_ANIMATIONS)[number];
  /** Seconds to offset the animation, so two pictures don't move in step. */
  delay?: number;
  opacity: number;
  /** Show it on phones too (off by default: phones are small). */
  onPhone: boolean;
  /** Only on these tabs (home, calendar, chores, lists, meals, draw, settings, weather). Default: all. */
  views?: string[];
}

export interface ThemeParticles {
  kind: (typeof PARTICLE_KINDS)[number];
  /** How many at once (1-60). */
  count: number;
  /** For "falling": pictures in the theme folder, picked at random. */
  images?: string[];
  /** For "snow" and "fireflies": the dot color. */
  color?: string;
  /** Pixels, the largest size (smaller ones vary below it). */
  size: number;
  onPhone: boolean;
}

export const THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const MAX_THEME_CSS_BYTES = 256 * 1024;
/** Files a theme folder may serve besides theme.css. */
export const THEME_ASSET_TYPES: Record<string, string> = {
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};
const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'];
const VIEW_NAMES = ['home', 'calendar', 'chores', 'lists', 'meals', 'draw', 'settings', 'weather'];

/** A relative path to a picture inside the theme folder, or why not. */
export function imagePathProblem(p: unknown): string | null {
  if (typeof p !== 'string' || !p || p.length > 120) return 'must be a file name like "images/wreath.svg"';
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.\-]*(\/[A-Za-z0-9_][A-Za-z0-9_.\-]*)*$/.test(p)) {
    return `"${p}": letters, digits, - _ . and / only, inside the theme folder`;
  }
  const ext = (p.match(/\.[a-z0-9]+$/i)?.[0] || '').toLowerCase();
  if (!IMAGE_EXTS.includes(ext)) return `"${p}": use .svg, .png, .webp, .jpg or .gif`;
  return null;
}

const num = (v: unknown, min: number, max: number, dflt: number): number | null => {
  if (v === undefined) return dflt;
  return typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null;
};

function validateDecoration(raw: unknown, i: number): { decoration?: ThemeDecoration; error?: string } {
  const where = `decorations[${i}]`;
  if (!raw || typeof raw !== 'object') return { error: `${where} must be an object` };
  const d = raw as Record<string, unknown>;
  const bad = imagePathProblem(d.image);
  if (bad) return { error: `${where}.image ${bad}` };
  const region = d.region ?? 'screen';
  if (!DECORATION_REGIONS.includes(region as never)) return { error: `${where}.region must be one of ${DECORATION_REGIONS.join(', ')}` };
  if (!DECORATION_PLACES.includes(d.place as never)) return { error: `${where}.place must be one of ${DECORATION_PLACES.join(', ')}` };
  const size = num(d.size, 8, 800, 96);
  if (size === null) return { error: `${where}.size must be a number of pixels (8-800)` };
  const shiftX = num(d.shiftX, -400, 400, 0);
  const shiftY = num(d.shiftY, -400, 400, 0);
  if (shiftX === null || shiftY === null) return { error: `${where}.shiftX/shiftY must be pixels (-400 to 400)` };
  const opacity = num(d.opacity, 0.05, 1, 1);
  if (opacity === null) return { error: `${where}.opacity must be between 0.05 and 1` };
  const animation = d.animation ?? 'none';
  if (!DECORATION_ANIMATIONS.includes(animation as never)) return { error: `${where}.animation must be one of ${DECORATION_ANIMATIONS.join(', ')}` };
  if (d.flip !== undefined && !['x', 'y', 'both'].includes(d.flip as string)) return { error: `${where}.flip must be "x", "y" or "both"` };
  const delay = num(d.delay, 0, 30, 0);
  if (delay === null) return { error: `${where}.delay must be 0-30 seconds` };
  const repeat = d.repeat === true;
  if (repeat && (d.place as string).includes('-')) return { error: `${where}.repeat works on an edge (top, bottom, left, right), not a corner` };
  let views: string[] | undefined;
  if (d.views !== undefined) {
    if (!Array.isArray(d.views) || d.views.some((v) => !VIEW_NAMES.includes(v as string))) {
      return { error: `${where}.views must list tabs: ${VIEW_NAMES.join(', ')}` };
    }
    views = d.views as string[];
  }
  return {
    decoration: {
      image: d.image as string,
      region: region as ThemeDecoration['region'],
      place: d.place as ThemeDecoration['place'],
      size,
      repeat,
      shiftX,
      shiftY,
      flip: d.flip as ThemeDecoration['flip'],
      animation: animation as ThemeDecoration['animation'],
      delay,
      opacity,
      onPhone: d.onPhone === true,
      views,
    },
  };
}

function validateParticles(raw: unknown): { particles?: ThemeParticles; error?: string } {
  if (!raw || typeof raw !== 'object') return { error: '"particles" must be an object' };
  const p = raw as Record<string, unknown>;
  if (!PARTICLE_KINDS.includes(p.kind as never)) return { error: `particles.kind must be one of ${PARTICLE_KINDS.join(', ')}` };
  const count = num(p.count, 1, MAX_PARTICLES, 30);
  if (count === null) return { error: `particles.count must be 1-${MAX_PARTICLES}` };
  const size = num(p.size, 2, 64, p.kind === 'falling' ? 24 : 6);
  if (size === null) return { error: 'particles.size must be 2-64 pixels' };
  let images: string[] | undefined;
  if (p.kind === 'falling') {
    if (!Array.isArray(p.images) || p.images.length === 0 || p.images.length > 8) return { error: 'particles.images: list 1-8 pictures for "falling"' };
    for (const img of p.images) {
      const bad = imagePathProblem(img);
      if (bad) return { error: `particles.images ${bad}` };
    }
    images = p.images as string[];
  }
  if (p.color !== undefined && (typeof p.color !== 'string' || !COLOR_RE.test(p.color.trim()))) return { error: 'particles.color must be a CSS color' };
  return {
    particles: { kind: p.kind as ThemeParticles['kind'], count: Math.round(count), images, color: (p.color as string | undefined)?.trim(), size, onPhone: p.onPhone === true },
  };
}

/** Every picture a manifest uses (to check that the files exist). */
export function manifestImages(m: ThemeManifest): string[] {
  return [
    ...new Set([...(m.decorations ?? []).map((d) => d.image), ...(m.particles?.images ?? []), ...(m.preview?.picture ? [m.preview.picture] : [])]),
  ];
}

/**
 * SVG pictures may hold scripts, so an SVG must be plain drawing: no scripts, event handlers,
 * embedded HTML, entities, or links to anything outside itself. (Lucarne also serves theme files
 * with a no-scripts security policy, and shows SVGs as images, where scripts never run.)
 */
export function svgProblems(svg: string): string[] {
  const problems: string[] = [];
  if (svg.length > 512 * 1024) problems.push('larger than 512 KB');
  if (/<script\b/i.test(svg)) problems.push('contains <script>');
  if (/\son[a-z]+\s*=/i.test(svg)) problems.push('contains event handlers (on...=)');
  if (/<foreignObject\b/i.test(svg)) problems.push('contains <foreignObject>');
  if (/<!ENTITY|<!DOCTYPE/i.test(svg)) problems.push('contains DOCTYPE/ENTITY');
  if (/javascript\s*:/i.test(svg)) problems.push('contains javascript:');
  if (/@import/i.test(svg)) problems.push('contains @import');
  if (/\bhref\s*=\s*["']\s*(?!#)/i.test(svg)) problems.push('links to something outside itself (only href="#id" is allowed)');
  if (/url\(\s*['"]?\s*(?!#)/i.test(svg)) problems.push('uses url() outside itself (only url(#id) is allowed)');
  if (/<(iframe|embed|object|image|use)\b[^>]*\b(src|data)\s*=/i.test(svg)) problems.push('embeds other files');
  return problems;
}

const COLOR_RE = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab)\([^()]{1,80}\))$/i;

export function validateManifest(raw: unknown, folderId: string): { manifest?: ThemeManifest; error?: string } {
  if (!raw || typeof raw !== 'object') return { error: 'theme.json must be a JSON object' };
  const m = raw as Record<string, unknown>;
  if (m.id !== folderId) return { error: `theme.json "id" must match the folder name ("${folderId}")` };
  if (!THEME_ID_RE.test(folderId)) return { error: 'Theme id: lowercase letters, digits and dashes, up to 40 characters' };
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 40) return { error: '"name" is required (up to 40 characters)' };
  if (m.mode !== 'light' && m.mode !== 'dark') return { error: '"mode" must be "light" or "dark"' };
  for (const k of ['author', 'description'] as const) {
    if (m[k] !== undefined && (typeof m[k] !== 'string' || (m[k] as string).length > (k === 'author' ? 60 : 200))) {
      return { error: `"${k}" must be text (${k === 'author' ? 60 : 200} characters at most)` };
    }
  }
  let preview: ThemeManifest['preview'];
  if (m.preview !== undefined) {
    if (!m.preview || typeof m.preview !== 'object') return { error: '"preview" must be an object of colors' };
    preview = {};
    for (const [k, v] of Object.entries(m.preview as Record<string, unknown>)) {
      if (k === 'picture') {
        const bad = imagePathProblem(v);
        if (bad) return { error: `preview.picture ${bad}` };
        preview.picture = v as string;
        continue;
      }
      if (!['canvas', 'surface', 'ink', 'accent'].includes(k)) continue;
      if (typeof v !== 'string' || !COLOR_RE.test(v.trim())) return { error: `preview.${k} must be a CSS color like #faf8f5` };
      (preview as Record<string, string>)[k] = v.trim();
    }
  }
  let decorations: ThemeDecoration[] | undefined;
  if (m.decorations !== undefined) {
    if (!Array.isArray(m.decorations) || m.decorations.length > MAX_DECORATIONS) return { error: `"decorations" must be a list (up to ${MAX_DECORATIONS})` };
    decorations = [];
    for (const [i, raw] of m.decorations.entries()) {
      const { decoration, error } = validateDecoration(raw, i);
      if (!decoration) return { error };
      decorations.push(decoration);
    }
  }
  let particles: ThemeParticles | undefined;
  if (m.particles !== undefined) {
    const r = validateParticles(m.particles);
    if (!r.particles) return { error: r.error };
    particles = r.particles;
  }
  let holiday: ThemeHoliday | undefined;
  if (m.holiday !== undefined) {
    const h = m.holiday as Record<string, unknown>;
    if (!h || typeof h !== 'object') return { error: '"holiday" must be an object' };
    if (typeof h.name !== 'string' || !h.name.trim() || h.name.length > 40) return { error: 'holiday.name is required (up to 40 characters)' };
    const bad = holidayDateProblem(h.date);
    if (bad) return { error: `holiday.date ${bad}` };
    const before = num(h.offerDaysBefore, 0, 60, 21);
    const after = num(h.keepDaysAfter, 0, 14, 0);
    if (before === null || !Number.isInteger(before)) return { error: 'holiday.offerDaysBefore must be 0-60 days' };
    if (after === null || !Number.isInteger(after)) return { error: 'holiday.keepDaysAfter must be 0-14 days' };
    holiday = { name: h.name.trim(), date: h.date as ThemeHoliday['date'], offerDaysBefore: before, keepDaysAfter: after };
  }
  return {
    manifest: {
      id: folderId,
      name: m.name.trim(),
      author: typeof m.author === 'string' ? m.author : undefined,
      description: typeof m.description === 'string' ? m.description : undefined,
      mode: m.mode,
      preview,
      decorations,
      particles,
      holiday,
      version: typeof m.version === 'number' ? m.version : 1,
    },
  };
}

/** Problems that stop a theme's CSS from loading (empty list = fine). */
export function cssProblems(css: string): string[] {
  const problems: string[] = [];
  if (new TextEncoder().encode(css).length > MAX_THEME_CSS_BYTES) problems.push('theme.css is larger than 256 KB');
  // Comments can't hide anything from these checks.
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/@import\b/i.test(code)) problems.push('@import is not allowed; put everything in theme.css');
  if (/<\s*\/?\s*(style|script)/i.test(code)) problems.push('HTML tags are not allowed in CSS');
  if (/javascript\s*:|expression\s*\(|behavior\s*:|-moz-binding/i.test(code)) problems.push('Script-like CSS is not allowed');
  if (/\\/.test(code.replace(/content\s*:\s*(['"])(?:\\.|(?!\1).)*\1/g, ''))) {
    problems.push('Backslash escapes are only allowed inside content: "..."');
  }
  for (const m of code.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    const target = m[2].trim();
    if (!target) continue;
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('//') || target.startsWith('/')) {
      problems.push(`url(${target}): only files inside the theme folder can be used (no web addresses or absolute paths)`);
    } else if (target.split(/[\\/]/).includes('..')) {
      problems.push(`url(${target}): ".." is not allowed`);
    } else {
      const ext = (target.match(/\.[a-z0-9]+(?=$|[?#])/i)?.[0] || '').toLowerCase();
      if (!THEME_ASSET_TYPES[ext]) problems.push(`url(${target}): use .woff2, .woff, .ttf, .otf, .svg, .png, .jpg, .webp or .gif files`);
    }
  }
  if (/\burl\(/i.test(code) && !/url\(\s*(['"]?)[^'")]*\1\s*\)/i.test(code)) problems.push('Malformed url()');
  return [...new Set(problems)];
}
