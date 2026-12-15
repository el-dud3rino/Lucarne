# Lucarne themes

A theme changes how Lucarne looks on every screen (the wall, phones and laptops) without changing
how it works. Pick one in **Settings → Theme**. The choice applies everywhere right away.

Lucarne ships with these:

| Theme | What it shows off |
|---|---|
| **Classic** | The original look. Nothing overridden. |
| **Night** | A full dark theme, made by remapping the color palette. |
| **Sage** | A light theme: new page and card colors, and sky-blue accents swapped for teal. |
| **Elven Forest** | A dark storybook theme: forest green and gold, serif headings, vines, filigree, fireflies. |
| **Easter** | Holiday theme: a garland of painted eggs, a nest on the cards, petals drifting down. |
| **4th of July** | Holiday theme: red, white and blue pennants, stars on the cards, star confetti. |
| **Thanksgiving** | Holiday theme: a garland of autumn leaves, acorns on the cards, leaves drifting down. |
| **Christmas** | Holiday theme: twinkling lights along the top bar, holly on the cards, falling snowflakes. |

The decorated themes are good starting points for your own: copy one, swap its pictures.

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

Allowed files: `.woff2`, `.woff`, `.ttf`, `.otf`, `.svg`, `.png`, `.jpg`, `.webp`, `.gif`. Only use fonts
and pictures you're allowed to share if you pass the theme on.

### Decorations

Decorations are pictures Lucarne lays over the screen: a string of lights, a wreath in a corner,
vines, a garland. They sit above the screens but below dialogs and the photo frame, and they
never block a tap. List them in `theme.json`:

```json
"decorations": [
  { "image": "images/lights.svg", "region": "header", "place": "bottom", "size": 44, "repeat": true, "shiftY": 38, "onPhone": true },
  { "image": "images/star.svg", "place": "top-right", "size": 120, "shiftX": 20, "shiftY": -20, "animation": "sway" }
]
```

| Field | Meaning |
|---|---|
| `image` | A picture in the theme folder (required). SVG is best: sharp at any size. |
| `region` | What it hangs on: `screen` (default), `header`, `sidebar` or `main` (the page area). |
| `place` | `top`, `bottom`, `left`, `right`, or a corner: `top-left`, `top-right`, `bottom-left`, `bottom-right` (required). |
| `size` | Pixels: the height on `top`/`bottom`, the width on `left`/`right` and corners. Default 96. |
| `repeat` | `true` repeats the picture along its edge, like a string of lights. Edges only. |
| `shiftX`, `shiftY` | Nudge in pixels. Push it past the edge to hang partly off screen, or below the top bar to drape over the cards. |
| `flip` | `"x"`, `"y"` or `"both"`: mirror it (reuse one corner vine for the opposite corner). |
| `animation` | `none` (default), `sway`, `twinkle` or `float`. `delay` (seconds) offsets it, so two pictures don't move in step. |
| `opacity` | 0.05 to 1. |
| `onPhone` | Show it on phones too. Off by default: phones are small. |
| `views` | Only on these tabs, e.g. `["home", "calendar"]`. Default: every tab. |

Twinkling lights trick (see Christmas): draw the bulbs in one strip and their glow in two more
strips (alternate bulbs), then give the glow strips `"animation": "twinkle"` with different
`delay`s.

Something falling or drifting across the whole screen goes in `particles`:

```json
"particles": { "kind": "falling", "images": ["images/leaf-1.svg", "images/leaf-2.svg"], "count": 14, "size": 26 }
```

`kind` is `snow` (dots), `fireflies` (glowing dots that wander) or `falling` (your pictures, 1-8
of them). `count` is 1-60 (keep it modest on slow wall computers), `size` the largest size in
pixels, `color` the dot color for snow and fireflies, and `onPhone` as above.

Add `"picture": "images/holly.svg"` to `preview` to show one of your pictures in the picker.

In **Settings → Theme**, the household can set decorations to **On**, **No motion** (pictures
stay, nothing moves or falls) or **Off**. A device set to reduce motion always gets No motion.

### Holiday themes

Give a theme a `holiday` and it becomes a holiday theme:

```json
"holiday": { "name": "Thanksgiving", "date": { "month": 11, "weekday": 4, "nth": 4 } }
```

- `date` is `"MM-DD"` (the same day every year, like `"12-25"` or `"10-31"`), `"easter"`, or
  `{ "month", "weekday", "nth" }` for days like the 4th Thursday of November (weekday 0 is
  Sunday; `"nth": -1` means the last one, as for Memorial Day).
- `offerDaysBefore` (default 21): from then on, Home asks whether to switch, with **Switch**,
  **Not this year** and **Don't ask again**. Settings → Theme can turn these offers off, or undo
  "Don't ask again".
- `keepDaysAfter` (default 0): how long the theme stays after the holiday. The day after that,
  Lucarne switches back to the everyday theme it had before. That happens whether the holiday
  theme was switched on from the offer or picked in Settings; choosing an everyday theme
  yourself cancels it.

### Styling more than colors

Besides `:root`, a theme can style these stable hooks. They won't be renamed:

| Selector | What it is |
|---|---|
| `html[data-theme="<id>"]` | Set while your theme is active |
| `[data-region="sidebar"]` | The wall's left navigation bar |
| `[data-region="header"]` | The top bar (family name, weather, clock) |
| `[data-region="main"]` | The page area. It also carries `data-view="home"`, `"calendar"`, `"chores"`, `"lists"`, `"meals"`, `"draw"`, `"settings"` or `"weather"` |
| `[data-region="bottom-bar"]` | The phone navigation bar |
| `[data-card]` | The cards on Home (`data-card="today"`, `"chores"`, `"lists"`). Christmas pins holly to them with `[data-card]::after`; give them `position: relative` first. |

Other class names inside the app can change in any release, so a theme that styles them may
break after an update.

### Rules

Themes are CSS only, so anyone's theme is safe to install. Lucarne refuses a theme whose CSS:

- uses `@import`, or a `url()` pointing at a web address or outside the theme folder
- contains anything script-like (`javascript:`, `expression()`, HTML tags)
- uses backslash escapes outside `content: "..."`
- is larger than 256 KB

SVG pictures must be plain drawings: no scripts, event handlers (`onload=` and the like),
`<foreignObject>`, DOCTYPE/entities, or links to anything outside the file (only `href="#id"`
and `url(#id)` inside it). Theme files are served with a policy that stops them running
anything even when opened directly.

A refused theme still appears in the picker, greyed out, with the reason.
