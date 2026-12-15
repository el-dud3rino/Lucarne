// npm run theme:check -- <theme folder> [...more]
// Checks a theme folder the way Lucarne will when loading it, and warns about hard-to-read text.
import fs from 'node:fs';
import path from 'node:path';
import { cssProblems, manifestImages, svgProblems, validateManifest } from '../src/shared/themeValidation.js';
import { contrastRatio, parseCssColor } from '../src/shared/colorContrast.js';

const dirs = process.argv.slice(2);
if (dirs.length === 0) {
  console.error('Usage: npm run theme:check -- themes/<id> [data/themes/<id> ...]');
  process.exit(2);
}

let failed = false;
for (const dir of dirs) {
  const id = path.basename(path.resolve(dir));
  const errors: string[] = [];
  const warnings: string[] = [];
  let manifestRaw: unknown;
  try {
    manifestRaw = JSON.parse(fs.readFileSync(path.join(dir, 'theme.json'), 'utf8'));
  } catch (err) {
    errors.push(`theme.json: ${(err as Error).message}`);
  }
  const { manifest, error } = manifestRaw ? validateManifest(manifestRaw, id) : { manifest: undefined, error: undefined };
  if (error) errors.push(`theme.json: ${error}`);
  let css = '';
  try {
    css = fs.readFileSync(path.join(dir, 'theme.css'), 'utf8');
  } catch {
    errors.push('theme.css is missing');
  }
  errors.push(...cssProblems(css));

  // Files referenced by url() must exist.
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    const target = m[2].trim().replace(/[?#].*$/, '');
    if (target && !/^[a-z]+:|^\//i.test(target) && !fs.existsSync(path.join(dir, target))) errors.push(`url(${target}): file not found`);
  }

  // Pictures named in theme.json must exist; every SVG must be plain drawing.
  if (manifest) {
    for (const img of manifestImages(manifest)) if (!fs.existsSync(path.join(dir, img))) errors.push(`${img}: file not found`);
  }
  const walk = (rel: string, depth: number): void => {
    if (depth > 3) return;
    for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r, depth + 1);
      else if (e.name.toLowerCase().endsWith('.svg')) {
        const bad = svgProblems(fs.readFileSync(path.join(dir, r), 'utf8'));
        if (bad.length) errors.push(`${r}: ${bad.join(', ')}`);
      }
    }
  };
  if (fs.existsSync(dir)) walk('', 0);

  // Readability of the main pairs, from the preview colors (what the picker shows).
  const p = manifest?.preview;
  if (p?.ink) {
    for (const bg of ['canvas', 'surface'] as const) {
      const a = p[bg] ? parseCssColor(p[bg]!) : null;
      const b = parseCssColor(p.ink);
      if (a && b) {
        const ratio = contrastRatio(a, b);
        if (ratio < 4.5) warnings.push(`Text (preview.ink) on ${bg} has contrast ${ratio.toFixed(1)}:1; aim for at least 4.5:1`);
      }
    }
  } else if (manifest) {
    warnings.push('Add preview colors (canvas, surface, ink, accent) so the theme picker can show it');
  }

  const status = errors.length ? 'FAIL' : 'OK  ';
  console.log(`${status} ${dir}${manifest ? ` (${manifest.name}, ${manifest.mode})` : ''}`);
  for (const e of errors) console.log(`  ✖ ${e}`);
  for (const w of warnings) console.log(`  ⚠ ${w}`);
  if (errors.length) failed = true;
}
process.exit(failed ? 1 : 0);
