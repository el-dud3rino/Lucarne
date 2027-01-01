# Changelog

Each release's notes on GitHub come from its section here. Before tagging `vX.Y.Z`, rename
`## [Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and start a fresh `## [Unreleased]` above it.
The release workflow stops if the tagged version has no section.

## [Unreleased]

## [0.4.2] - 2026-12-31

**A warning for high-protein kid dinners.** Smart plan now says so when you ask for meals that are both high protein and kid friendly.

### Added
- Smart plan warns when **High protein** and **Kid friendly** are both on, because that much protein is above U.S. guidelines for children. The README has a health and nutrition disclaimer.

## [0.4.1] - 2026-12-31

**Kid-friendly dinners.** Smart plan can leave out the meals toddlers struggle with, and the README has fresh screenshots of everything new since v0.2.

### Added
- **Kid friendly** in Smart plan leaves out soups, stews, chili and spicy dishes, going by the recipe's name, tags and steps. Combine it with high protein and any of the diets. If you also ask for soup, Lucarne skips that and tells you.

### Docs
- Screenshots retaken, with new ones for Smart plan, the grocery check, "I ate this", to-dos and themes. The home page and privacy policy now cover Google Tasks and Google Health.

## [0.4.0] - 2026-12-31

**Smart meal planning and Google Health.** Tell Lucarne how you want to eat and cook this week, and it finds real recipes that fit and shows how much of each package you'll use. After dinner, tap "I ate this" to log the calories and macros to Google Health.

### Added
- **Smart plan** (Meals → Plan my week): set nights, people, what sounds good, foods to leave out, diet, a time limit, how you'd like to cook this week (such as crockpot or one pot), a high-protein option and equipment you don't have, and Lucarne builds a week of real recipes that fit, sharing fresh ingredients where it can. Before saving, a grocery check shows each package, how much of it the week uses and what's left. Swap dinners, then save them and add whole packages to the grocery list. The earlier planner is still there as **Rotate my recipes**.
- **I ate this** in cook mode logs a serving's calories, protein, carbs and fat to an adult's Google Health, with Undo. Connect each person in Settings → Google Health; it needs the Google Health API turned on in your Google Cloud project (see the README).
- The weekly plan shows a dinner's note, such as "Make 1.5× the recipe for 6".

## [0.3.0] - 2026-12-15

**Themes, holiday decorations and Google Tasks.** Pick a look for the wall, from Night and Sage to Elven Forest, or let Lucarne offer Christmas, Thanksgiving, Easter and 4th of July themes ahead of each holiday and switch back after. Google Tasks now fill a To-Do list, and deleted Google Calendar events leave the wall.

### Added

- **Decorated themes:** Elven Forest, plus holiday themes for Easter, the 4th of July, Thanksgiving and Christmas. A theme can now hang pictures over the screen (lights or a garland along the top bar, vines, holly on the cards) and add falling snow, drifting leaves or fireflies. Decorations never block a tap, sit under dialogs and the photo frame, and can be set to On, No motion or Off in Settings → Theme. Themes may use SVG pictures (checked for scripts). See THEMES.md → Decorations.
- **Holiday themes:** three weeks before a holiday, Home offers to switch to its theme (Switch, Not this year, Don't ask again), and the day after the holiday Lucarne switches back to your everyday theme. Offers can be turned off in Settings → Theme. Theme authors set the date in theme.json (a fixed day, Easter, or a day like the 4th Thursday of November).
- Themes: pick **Classic**, **Night** (dark) or **Sage** in Settings → Theme, and every screen switches at once. Add your own in `data/themes/`: a theme is CSS colors (plus optional fonts and pictures from its own folder), checked by Lucarne so it can't load anything from the internet. See THEMES.md, and `npm run theme:check`.
- Google Tasks: turn it on per Google account in Settings, and open tasks come into a To-Do list, tagged with whose they are (the account owner, such as Dad) and showing due dates. Only tasks due within the next 1, 2 or 4 weeks (4 by default, or any time) show; overdue and undated tasks always do. Checking off, un-checking, renaming or deleting one on the wall does the same in Google. Accounts linked earlier need to be linked once more to allow Tasks, and the Google Tasks API must be enabled in your Google Cloud project.
- To-do items show their due date and whose they are, on the Lists page and on Home.

### Changed
- Manage List only offers "Group by grocery aisles" on grocery lists.
- A list filled by Google Tasks shows as "Synced with Google Tasks" in the Google Keep settings instead of offering a Keep link (a list can't sync with both).

### Fixed
- Google Calendar: events deleted in Google could stay on the wall. Deleting a whole repeating event now removes all of its days. Each calendar also does a full check once a day (and whenever Google asks for one), which removes anything Google no longer has. If Google ever returns an empty calendar while the wall still has events, nothing is removed and Settings shows a sync problem instead.

## [0.2.2] - 2026-12-15

**A weather page, a roomier Home, and calendar sync you can trust.** New and changed Google events now always arrive, people you tag in Lucarne stay tagged, and Google Keep sync works in Docker.

### Added
- Home shows drive time on today's events, the same as the calendar: "Mom driving · 20 min · leave 3:40 PM".
- **Weather page.** Tap the weather in the top right corner for today's conditions (feels like, rain chance, wind, humidity, UV, sunrise and sunset), the next 12 hours, and the next 5 days. Back returns to where you were.
- **Google Keep sync works in Docker.** The image now includes the Python Keep helper. Link an account with `docker compose exec -it lucarne npm run keep:login`.

### Changed
- Home: today's calendar now takes about a third of the width instead of half, and on the wall the chore columns share the space, so everyone's chores fit without scrolling sideways.

### Fixed
- Google Calendar: if you changed who an event is for in Lucarne (for example from Family to Mom), it switched back the next time the event changed in Google (say, a location was added). It now keeps your pick. Reassigning a whole calendar in Settings also leaves events you've tagged individually alone, and events you create in Lucarne keep the people you picked. Choosing the calendar's usual person again hands the event back to the calendar.
- Magic Import on phones opened only the camera. It now lets you take a photo or pick one from your library (screenshots and older photos too) ([#6](https://github.com/el-dud3rino/Lucarne/issues/6)).
- Google Calendar: new and changed events could stop arriving. When Google split its answer into pages, Lucarne read only the first page, then kept asking for the same page. It now reads every page.
- Calendar sync no longer rewrites events that haven't changed, so screens only reload when something really changed. Holiday calendars, which Google sends in full every time, are now checked twice a day instead of every 90 seconds. **Sync Now** still checks them right away.
- Recipe Box: cards were squeezed to fit the screen, which cut off every recipe's name, description and times. Cards now keep their full height and the box scrolls.

## [0.2.1] - 2026-11-16

**Phone polish.** Readable photo-frame brief, one people picker on Chores, a Meals toolbar that fits, and docs brought up to date.

### Fixed
- Photo frame on phones: today's brief was squeezed beside the clock, so event names showed only a letter or two. On phones the clock now sits above the brief, which uses the full width.
- Chores on phones had two people pickers (the header filter and the avatar row). The avatar row is now the only one there; the header filter stays on the calendar.
- Meals on phones: the toolbar no longer wraps into two-line buttons or cuts off **Import**. Phones get short labels (Plan, Recipes, Today, Plan week, Groceries, Import).

### Docs
- README updated for 0.2.0: phone agenda and month, swiping, multi-day bars, "+N more", Skip, away-aware chores, collapsible aisles and the phone meal list. Screenshots retaken, with new phone shots of month, chores and meals.

## [0.2.0] - 2026-11-13

**Smoother on phones and on the wall.** The phone calendar is rebuilt as a list you can actually read, multi-day events are drawn once instead of on every day, and chores know when someone is away.

### Phone
- **Calendar list:** each day shows its date on the left and compact event rows on the right, with about a week on one screen. Trips show "Day 3 of 7" and later days collapse to a slim row. Dinner shows when one is planned.
- **Calendar month:** dots for each day's events; tap a day to see its events underneath.
- 5-Day, Week and People are wall-only now. A + button sits in the corner, a "Today" button appears when you've moved away, and Countdowns, Magic Import and the calendar filter live under the ⋯ button.
- **Chores:** pick one person at a time from a row of avatars, instead of side-scrolling columns.
- **Meals:** a list of days with Breakfast, Lunch and Dinner rows (they were hidden before), opening on today.
- **Lists:** aisle sections fold up, and checked-off items hide behind a "Completed" toggle.
- **Home:** the Today card is no longer squashed, and the top header is shorter.

### Wall display
- **Multi-day events** are one bar across the days in 5-Day, Week and Month, instead of repeating in every day.
- **Month view** never cuts an event in half: when a day is full it shows a "+N more" chip; tap the date to see everything that day.
- **Finished events fade** in every calendar view.
- **Filter menu:** show or hide birthdays, holidays, dinner plans and weather on the calendar. Week view shows how many events each day has.

### Everywhere
- **Swipe left or right** to change days on the calendar, chores and meals (or months in month view), with a quick slide.
- **Away from home:** when someone has a vacation or trip (all-day or multi-day, not at your home address), their chores move to **Up for grabs** so anyone can do them for the stars. Each event has an "Away from home" setting: Auto, Away or Not away. Family-wide events never send everyone away automatically.
- **Skip a chore** for one day: no stars, and it doesn't count as missed. Tap it again to undo.

## [0.1.2] - 2026-11-13

Fixes for using Lucarne on a phone.

### Fixed
- The bottom tab bar no longer hides behind the phone browser's address bar, so you can leave the calendar and switch tabs
- Moving back or forward in the 5-Day and Week calendar views now shows which days are on screen (for example "Nov 18 – 22") instead of only the month
- The calendar's day list jumps back to the first day when you change dates or views

### Changed
- The calendar's Today button is highlighted only when today is on screen

## [0.1.1] - 2026-11-10

**Lucarne now runs in Docker.** Images are published for regular PCs (amd64) and the Raspberry Pi (arm64):

```bash
mkdir lucarne && cd lucarne
curl -fsSL -O https://raw.githubusercontent.com/el-dud3rino/Lucarne/main/docker-compose.yml
curl -fsSL -o .env https://raw.githubusercontent.com/el-dud3rino/Lucarne/main/.env.example
nano .env                 # set TZ, for example TZ=America/Chicago
docker compose up -d      # then open http://localhost:3001
```

Your data is kept in the `lucarne-data` volume. See [Run with Docker](https://github.com/el-dud3rino/Lucarne#run-with-docker) for updates, backups and what isn't supported in Docker yet (Google Keep sync).

### Added
- A Docker image (`ghcr.io/el-dud3rino/lucarne`) and `docker-compose.yml`, with a health check, a non-root user and a persistent data volume
- Every change is now built and checked in Docker automatically before release

### Changed
- Release notes now come from this changelog
- `.env.example` documents the `TZ` setting

### Testers wanted
Lucarne has mostly been tested on Windows so far. If you run it on a Raspberry Pi, in Docker, or on a touchscreen, please [open an issue](https://github.com/el-dud3rino/Lucarne/issues) or post in [Discussions](https://github.com/el-dud3rino/Lucarne/discussions), whether it works or it doesn't.

## [0.1.0] - 2026-11-05

**Lucarne's first public release.** Lucarne is a self-hosted family hub for a wall touchscreen: a shared calendar, chores and rewards, meal planning, grocery lists and a photo frame. Everything runs on a Raspberry Pi or small PC in your home, your data is one SQLite file on that device, and there's no subscription.

![Lucarne Home screen on a 1080p wall display](https://raw.githubusercontent.com/el-dud3rino/Lucarne/main/docs/screenshots/home.jpg)

## What's in it

- **Home screen:** today's calendar, each person's chores, tonight's dinner, the weather and every list, all on one screen.
- **Calendar:** two-way Google Calendar sync for several accounts, `.ics` links (school, TeamSnap, iCloud, Outlook), birthdays and holidays, countdowns, and "leave in 12 min" alerts with drive times.
- **Chores, routines, habits and rewards:** kids earn stars, spend them on rewards, and have a picture-based **Kid Mode** for those who can't read yet.
- **Lists and groceries:** items sorted by store aisle, quantities merged, one-tap "usual items", and optional Google Keep sync ("Hey Google, add milk").
- **Meals:** a weekly planner, a recipe box, recipe import from a URL without the ads, a full-screen Cook Mode with timers, and ingredients sent to the grocery list.
- **Draw:** a crayon, marker and paint pad for little kids. Their drawings show up in the photo screensaver.
- **Photo screensaver:** Google Photos Picker, shared albums of any size, or your own uploads, stored locally.
- **Built for a wall:** an on-screen keyboard, large touch targets, offline mode, and automatic daily backups with one-tap restore.
- **Phone companion:** any phone on your home Wi-Fi gets the same app with a mobile layout.
- **Optional AI features** using your own Gemini key: Magic Import pulls events from a photo of a flyer, meal search finds real recipes, and Plan my week fills your dinners.

## Install

**Try it on your computer** (Node.js 22.5+):
```bash
git clone https://github.com/el-dud3rino/Lucarne.git
cd Lucarne && npm install && npm run build && npm start
```
Then open http://localhost:3001. It starts with a demo family you can rename or delete.

**On a Raspberry Pi:** download `lucarne-v0.1.0.tar.gz` below. It's prebuilt, so there's no build step. Then follow the [Raspberry Pi guide](https://github.com/el-dud3rino/Lucarne#installing-on-a-raspberry-pi-wall-display).

Recommended hardware: a Raspberry Pi 5 (4 GB) booting from an SSD, and a 15–24" 1920×1080 touchscreen.

## This is an early release, so feedback is welcome

Lucarne is new and has mostly been tested on Windows so far, so expect rough edges. Testers running it on a Raspberry Pi or in Docker are especially welcome.

- 🐛 Found a bug? [Open an issue](https://github.com/el-dud3rino/Lucarne/issues).
- 💬 Ideas, questions, or a photo of your setup? Post in [Discussions](https://github.com/el-dud3rino/Lucarne/discussions).
- ⭐ If it's useful to you, a star helps other families find it.

*Lucarne is an independent project and is not affiliated with or endorsed by Skylight.*
