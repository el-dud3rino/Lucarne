import test from 'node:test';
import assert from 'node:assert/strict';
import { cssProblems, svgProblems, validateManifest } from '../../src/shared/themeValidation.js';
import { contrastRatio, parseCssColor } from '../../src/shared/colorContrast.js';

const good = { id: 'harbor', name: 'Harbor', mode: 'dark', preview: { canvas: '#0f1a2b', ink: 'oklch(98% 0.01 250)' } };

test('validateManifest: accepts a good manifest, explains bad ones', () => {
  assert.equal(validateManifest(good, 'harbor').manifest?.name, 'Harbor');
  assert.match(validateManifest(good, 'other').error!, /match the folder name/);
  assert.match(validateManifest({ ...good, id: 'Bad_Id' }, 'Bad_Id').error!, /lowercase/);
  assert.match(validateManifest({ ...good, name: '' }, 'harbor').error!, /name/);
  assert.match(validateManifest({ ...good, mode: 'sepia' }, 'harbor').error!, /mode/);
  assert.match(validateManifest({ ...good, preview: { canvas: 'url(x)' } }, 'harbor').error!, /preview.canvas/);
  assert.match(validateManifest('nope', 'harbor').error!, /object/);
});

test('cssProblems: plain variables, fonts and pictures from the folder are fine', () => {
  const css = `/* note: url(https://x) in a comment is ignored */
    @font-face { font-family: "H"; src: url("fonts/h.woff2") format("woff2"); }
    :root { --color-canvas: #000; --font-sans: "H", serif; }
    [data-region="sidebar"] { background-image: url(images/rope.webp); }
    .x::before { content: "\\2022"; }`;
  assert.deepEqual(cssProblems(css), []);
});

test('cssProblems: nothing from the internet, outside the folder, or script-like', () => {
  const cases: Array<[string, RegExp]> = [
    ['@import "x.css";', /@import/],
    [':root{background:url(https://evil.example/x.png)}', /web addresses/],
    [':root{background:url(//evil.example/x.png)}', /web addresses/],
    [':root{background:url("/api/settings")}', /absolute/],
    [':root{background:url(data:image/png;base64,AAAA)}', /web addresses/],
    [':root{background:url(../secret.png)}', /\.\./],
    [':root{background:url(x.html)}', /\.woff2/],
    ['a{b:expression(alert(1))}', /Script-like/],
    ['a{background:url(javascript:alert(1))}', /Script-like/],
    ['</style><script>alert(1)</script>', /HTML tags/],
    [':root{--x: \\75 rl(https://e)}', /Backslash/],
    [':root{--x:' + 'a'.repeat(300 * 1024) + '}', /256 KB/],
  ];
  for (const [css, re] of cases) {
    const problems = cssProblems(css);
    assert.ok(problems.some((p) => re.test(p)), `${css.slice(0, 60)} -> ${JSON.stringify(problems)}`);
  }
});

test('contrast: hex and oklch parse; ratios match WCAG', () => {
  const white = parseCssColor('#fff')!;
  const black = parseCssColor('#000000')!;
  assert.equal(Math.round(contrastRatio(white, black)), 21);
  const slate800 = parseCssColor('oklch(27.9% 0.041 260.031)')!; // Tailwind slate-800 ~ #1d293d
  assert.ok(Math.abs(slate800[0] - 0x1d / 255) < 0.02 && Math.abs(slate800[2] - 0x3d / 255) < 0.02, JSON.stringify(slate800));
  assert.ok(contrastRatio(parseCssColor('#faf8f5')!, slate800) > 12);
  assert.equal(parseCssColor('tomato'), null);
});

test('decorations: defaults filled in, bad ones explained', () => {
  const ok = validateManifest(
    { ...good, decorations: [{ image: 'images/lights.svg', region: 'header', place: 'bottom', size: 40, repeat: true, animation: 'twinkle', delay: 1 }] },
    'harbor'
  );
  assert.deepEqual(ok.manifest?.decorations?.[0], {
    image: 'images/lights.svg',
    region: 'header',
    place: 'bottom',
    size: 40,
    repeat: true,
    shiftX: 0,
    shiftY: 0,
    flip: undefined,
    animation: 'twinkle',
    delay: 1,
    opacity: 1,
    onPhone: false,
    views: undefined,
  });
  const bad = (d: unknown) => validateManifest({ ...good, decorations: [d] }, 'harbor').error ?? '';
  assert.match(bad({ image: '../x.svg', place: 'top' }), /letters, digits/);
  assert.match(bad({ image: 'https://e.example/x.svg', place: 'top' }), /letters, digits/);
  assert.match(bad({ image: 'x.html', place: 'top' }), /\.svg/);
  assert.match(bad({ image: 'x.svg', place: 'middle' }), /place/);
  assert.match(bad({ image: 'x.svg', place: 'top', region: 'footer' }), /region/);
  assert.match(bad({ image: 'x.svg', place: 'top-left', repeat: true }), /corner/);
  assert.match(bad({ image: 'x.svg', place: 'top', size: 5000 }), /size/);
  assert.match(bad({ image: 'x.svg', place: 'top', views: ['garage'] }), /views/);
  assert.match(validateManifest({ ...good, decorations: Array(30).fill({ image: 'x.svg', place: 'top' }) }, 'harbor').error!, /up to 24/);
});

test('particles: kinds, limits and pictures', () => {
  assert.equal(validateManifest({ ...good, particles: { kind: 'snow' } }, 'harbor').manifest?.particles?.count, 30);
  assert.match(validateManifest({ ...good, particles: { kind: 'falling' } }, 'harbor').error!, /images/);
  assert.match(validateManifest({ ...good, particles: { kind: 'snow', count: 500 } }, 'harbor').error!, /count/);
  assert.match(validateManifest({ ...good, particles: { kind: 'rain' } }, 'harbor').error!, /kind/);
  assert.match(validateManifest({ ...good, particles: { kind: 'snow', color: 'url(x)' } }, 'harbor').error!, /color/);
});

test('svgProblems: plain drawings pass, anything active is refused', () => {
  assert.deepEqual(
    svgProblems('<svg xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="c"/></defs><g clip-path="url(#c)"><use href="#c"/></g></svg>'),
    []
  );
  for (const [svg, re] of [
    ['<svg><script>alert(1)</script></svg>', /script/],
    ['<svg onload="alert(1)"/>', /event handlers/],
    ['<svg><foreignObject><div/></foreignObject></svg>', /foreignObject/],
    ['<!DOCTYPE svg [<!ENTITY x "y">]><svg/>', /DOCTYPE/],
    ['<svg><a href="javascript:alert(1)"/></svg>', /javascript/],
    ['<svg><image href="https://e.example/x.png"/></svg>', /outside itself/],
    ['<svg><image xlink:href="/api/settings"/></svg>', /outside itself/],
    ['<svg><rect fill="url(https://e.example/p)"/></svg>', /url\(\)/],
  ] as Array<[string, RegExp]>) {
    assert.ok(svgProblems(svg).some((p) => re.test(p)), `${svg} -> ${JSON.stringify(svgProblems(svg))}`);
  }
});
