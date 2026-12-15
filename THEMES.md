# Lucarne themes

A theme changes how Lucarne looks on every screen (the wall, phones and laptops) without changing
how it works. Pick one in **Settings → Theme**. The choice applies everywhere right away.

Lucarne ships with three:

| Theme | What it shows off |
|---|---|
| **Classic** | The original look. Nothing overridden. |
| **Night** | A full dark theme, made by remapping the color palette. |
| **Sage** | A light theme: new page and card colors, and sky-blue accents swapped for teal. |

## Make your own

1. Copy a theme folder, for example `themes/sage`, into `data/themes/` (next to your database) and
   rename it, say `data/themes/harbor`. With Docker that's the `lucarne-data` volume:
   `docker compose cp themes/sage lucarne:/app/data/themes/harbor`.
2. Edit `theme.json`: set `"id"` to the folder name (`"harbor"`), and give it a name, description,
   `"mode"` (`"light"` or `"dark"`) and preview colors for the picker.
3. Edit `theme.css` (see below).
4. Check it: `npm run theme:check -- data/themes/harbor`.
5. In **Settings → Theme**, tap **Refresh**, then pick it. After editing the CSS again, reload the page.

### theme.json

```json
{
  "id": "harbor",
  "name": "Harbor",
  "author": "The Parkers",
  "description": "Navy cards and brass accents.",
  "mode": "dark",
  "preview": { "canvas": "#0f1a2b", "surface": "#16233a", "ink": "#f1f5f9", "accent": "#c9a227" }
}
```

`id` uses lowercase letters, digits and dashes, and must match the folder name. A theme in
`data/themes` can't reuse a built-in theme's id.

### theme.css

A theme sets CSS variables on `:root`. There are two kinds.

**Roles** say what something is, not its shade:

| Variable | Used for |
|---|---|
| `--color-canvas` | The page background |
| `--color-surface` | Cards, panels, inputs |
| `--color-panel` | The on-screen keyboard tray |
| `--color-inverse` / `--color-inverse-hover` | Dark buttons and selected chips (with white text) |
| `--color-scrim` | The dimmed backdrop behind dialogs |
| `--color-backdrop` | Behind photos on the photo frame |
| `--font-sans` | The font for everything |

**Palette colors** are Tailwind's: `--color-<family>-<shade>`, families `slate`, `stone`, `sky`,
`amber`, `rose`, `emerald`, `violet`, and so on, shades `50` (palest) to `950` (darkest).
Lucarne's text is mostly `slate-700`/`800`, muted text `stone-400`/`500`, borders `stone-200`,
and the main accent is `sky-600`. Overriding a family changes it everywhere it's used. Sage, for
example, sets every `--color-sky-*` to the matching teal color.

For a dark theme, remap the whole palette (pale shades become dark and dark become pale) as
`scripts/generate-night-theme.mjs` does for Night, then adjust. Set `color-scheme: dark` too, so
scroll bars and form controls follow.

Things themes don't change: each person's own color, and the drawing pad (it's paper, so it stays
white).

### Fonts and pictures

Put files in the theme folder and refer to them with relative paths:

```css
@font-face {
  font-family: "Harbor Serif";
  src: url("fonts/harbor-serif.woff2") format("woff2");
}
:root {
  --font-sans: "Harbor Serif", Georgia, serif;
}
[data-region="sidebar"] {
  background-image: url("images/rope.webp");
}
```

Allowed files: `.woff2`, `.woff`, `.ttf`, `.otf`, `.png`, `.jpg`, `.webp`, `.gif`. Only use fonts
and pictures you're allowed to share if you pass the theme on.

### Styling more than colors

Besides `:root`, a theme can style these stable hooks. They won't be renamed:

| Selector | What it is |
|---|---|
| `html[data-theme="<id>"]` | Set while your theme is active |
| `[data-region="sidebar"]` | The wall's left navigation bar |
| `[data-region="header"]` | The top bar (family name, weather, clock) |
| `[data-region="main"]` | The page area. It also carries `data-view="home"`, `"calendar"`, `"chores"`, `"lists"`, `"meals"`, `"draw"`, `"settings"` or `"weather"` |
| `[data-region="bottom-bar"]` | The phone navigation bar |

Other class names inside the app can change in any release, so a theme that styles them may
break after an update.

### Rules

Themes are CSS only, so anyone's theme is safe to install. Lucarne refuses a theme whose CSS:

- uses `@import`, or a `url()` pointing at a web address or outside the theme folder
- contains anything script-like (`javascript:`, `expression()`, HTML tags)
- uses backslash escapes outside `content: "..."`
- is larger than 256 KB

A refused theme still appears in the picker, greyed out, with the reason.
