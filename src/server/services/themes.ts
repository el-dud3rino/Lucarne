import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db/connection.js';
import {
  cssProblems,
  manifestImages,
  svgProblems,
  THEME_ASSET_TYPES,
  THEME_ID_RE,
  validateManifest,
  type ThemeManifest,
} from '../../shared/themeValidation.js';
import { localToday, upcomingHoliday } from '../../shared/holidays.js';

/** Themes shipped with Lucarne (repo/image `themes/`) and ones the household adds (`data/themes/`). */
export const BUILT_IN_THEMES_DIR = path.resolve(process.env.LUCARNE_THEMES_DIR || './themes');
export const USER_THEMES_DIR = path.join(DATA_DIR, 'themes');
export const DEFAULT_THEME_ID = 'classic';

export interface ThemeInfo extends Partial<ThemeManifest> {
  id: string;
  builtIn: boolean;
  /** Why the theme can't be used (missing or invalid files). */
  error?: string;
}

function readTheme(dir: string, id: string, builtIn: boolean): ThemeInfo {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8'));
  } catch (err) {
    const missing = (err as NodeJS.ErrnoException).code === 'ENOENT';
    return { id, name: id, builtIn, error: missing ? 'theme.json is missing' : 'theme.json is not valid JSON' };
  }
  const { manifest, error } = validateManifest(raw, id);
  if (!manifest) return { id, name: id, builtIn, error };
  let css: string;
  try {
    css = fs.readFileSync(path.join(dir, 'theme.css'), 'utf8');
  } catch {
    return { ...manifest, builtIn, error: 'theme.css is missing' };
  }
  const problems = cssProblems(css);
  for (const img of manifestImages(manifest)) {
    if (!fs.existsSync(path.join(dir, ...img.split('/')))) problems.push(`${img} is missing`);
  }
  for (const svg of svgFiles(dir)) {
    const bad = svgProblems(fs.readFileSync(path.join(dir, svg), 'utf8'));
    if (bad.length) problems.push(`${svg}: ${bad.join(', ')}`);
  }
  return problems.length ? { ...manifest, builtIn, error: problems.join(' · ') } : { ...manifest, builtIn };
}

/** SVG files in a theme folder (a few levels deep), relative with forward slashes. */
function svgFiles(dir: string, prefix = '', depth = 0): string[] {
  if (depth > 3) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(dir, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...svgFiles(dir, rel, depth + 1));
    else if (e.name.toLowerCase().endsWith('.svg')) out.push(rel);
  }
  return out.slice(0, 300);
}

function folders(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('_'))
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/** Every theme, built-in first. Read fresh each time so a theme dropped into data/themes shows up. */
export function listThemes(): ThemeInfo[] {
  const builtIn = folders(BUILT_IN_THEMES_DIR).map((id) => readTheme(path.join(BUILT_IN_THEMES_DIR, id), id, true));
  const builtInIds = new Set(builtIn.map((t) => t.id));
  const user = folders(USER_THEMES_DIR).map((id) =>
    builtInIds.has(id)
      ? { id, name: id, builtIn: false, error: `"${id}" is the name of a built-in theme; rename the folder and its id` }
      : readTheme(path.join(USER_THEMES_DIR, id), id, false)
  );
  // Classic, then everyday themes A-Z, then holiday themes in the order they come up.
  const today = localToday();
  const rank = (t: ThemeInfo) => (t.id === DEFAULT_THEME_ID ? '0' : t.holiday && !t.error ? `2${upcomingHoliday(t.holiday, today).date}` : `1${t.id}`);
  builtIn.sort((a, b) => rank(a).localeCompare(rank(b)));
  return [...builtIn, ...user];
}

export function findTheme(id: string): ThemeInfo | undefined {
  if (!THEME_ID_RE.test(id)) return undefined;
  return listThemes().find((t) => t.id === id);
}

/** Absolute path of a file a theme may serve, or null (unknown theme, invalid theme, bad name or type). */
export function themeFilePath(id: string, file: string): { filePath: string; type: string } | null {
  const theme = findTheme(id);
  if (!theme || theme.error) return null;
  const root = path.join(theme.builtIn ? BUILT_IN_THEMES_DIR : USER_THEMES_DIR, id);
  const parts = file.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || p.startsWith('.') || p.includes('\\'))) return null;
  const filePath = path.resolve(root, ...parts);
  if (!filePath.startsWith(root + path.sep)) return null;
  const ext = path.extname(filePath).toLowerCase();
  const type = file === 'theme.css' ? 'text/css; charset=utf-8' : THEME_ASSET_TYPES[ext];
  if (!type) return null;
  try {
    if (!fs.statSync(filePath).isFile()) return null;
    // Checked again here, so a file changed after the list was read is still never served unsafe.
    if (ext === '.svg' && svgProblems(fs.readFileSync(filePath, 'utf8')).length) return null;
  } catch {
    return null;
  }
  return { filePath, type };
}
