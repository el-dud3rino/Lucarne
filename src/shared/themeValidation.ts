/**
 * Rules for theme folders (themes/<id>/ and data/themes/<id>/). Shared by the server and
 * `npm run theme:check`, so a theme that passes the check is one Lucarne will load.
 *
 * A theme is CSS only: no scripts, and nothing loaded from the internet (fonts and images
 * must sit in the theme's own folder and be referenced with relative url()s).
 */

export interface ThemeManifest {
  id: string;
  name: string;
  author?: string;
  description?: string;
  mode: 'light' | 'dark';
  /** Colors for the picker's preview card. */
  preview?: { canvas?: string; surface?: string; ink?: string; accent?: string };
  /** Lucarne theme format version (1). */
  version?: number;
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
};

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
      if (!['canvas', 'surface', 'ink', 'accent'].includes(k)) continue;
      if (typeof v !== 'string' || !COLOR_RE.test(v.trim())) return { error: `preview.${k} must be a CSS color like #faf8f5` };
      (preview as Record<string, string>)[k] = v.trim();
    }
  }
  return {
    manifest: {
      id: folderId,
      name: m.name.trim(),
      author: typeof m.author === 'string' ? m.author : undefined,
      description: typeof m.description === 'string' ? m.description : undefined,
      mode: m.mode,
      preview,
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
      if (!THEME_ASSET_TYPES[ext]) problems.push(`url(${target}): use .woff2, .woff, .ttf, .otf, .png, .jpg, .webp or .gif files`);
    }
  }
  if (/\burl\(/i.test(code) && !/url\(\s*(['"]?)[^'")]*\1\s*\)/i.test(code)) problems.push('Malformed url()');
  return [...new Set(problems)];
}
