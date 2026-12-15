import fs from 'node:fs';
import { Hono } from 'hono';
import { listThemes, themeFilePath } from '../services/themes.js';

/** /api/themes: every theme, with why one can't be used. */
export const themesRouter = new Hono();
themesRouter.get('/', (c) => c.json(listThemes()));

/** /themes/<id>/<file>: a theme's theme.css, fonts and pictures (nothing else). */
export const themeFilesRouter = new Hono();
themeFilesRouter.get('/:id/*', (c) => {
  const id = c.req.param('id');
  const prefix = `/themes/${id}/`;
  const rest = c.req.path.startsWith(prefix) ? c.req.path.slice(prefix.length) : '';
  let file: string;
  try {
    file = decodeURIComponent(rest);
  } catch {
    return c.text('Not found', 404);
  }
  const found = themeFilePath(id, file);
  if (!found) return c.text('Not found', 404);
  return new Response(fs.readFileSync(found.filePath), {
    headers: {
      'Content-Type': found.type,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      // Even opened on its own, a theme file can't run scripts or load anything.
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; sandbox",
    },
  });
});
