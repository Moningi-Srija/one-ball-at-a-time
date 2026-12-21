# One Ball at a Time

> Five in the air, one in hand.

**One Ball at a Time** is a personal focus tracker for the moment when choosing feels harder than doing. Pick what matters, start one concrete task, finish it, and keep visible proof of the life you actually lived.

## Try the public demo

[Open the no-login public demo](https://one-ball-at-a-time.onrender.com/demo)

The demo keeps its task, focus-session, progress-goal, and expense state separate from the owner's private data:

- its task, focus-session, progress-goal, and expense data are never sent to the app's private APIs;
- its sample data and every change you make stay in your browser's `localStorage`;
- **Reset demo** restores the original sample board;
- the public copy uses generic protected body and future-building slots.

The normal root URL (`/`) remains the owner's PIN-protected, database-backed app.

## What it does

- Keeps a focused board of five: three flexible priorities plus body and future-building slots, each independently unlockable from the Board. Unlocking preserves existing tasks and makes room for any category; locking again reuses a matching-category task or an empty slot, never deleting or retagging tasks. Preferences sync to PostgreSQL in the private app and stay browser-local in the demo. Both slots start locked for existing and new boards.
- Adds a persistent **Study Goal Calendar** with a custom date range and per-day advance checklists.
- Adds a dedicated **Notes to self** tab styled as **Phil’s-osophy**, a Phil Dunphy-inspired journal filled with the user's own reminders, numbered lessons, ruled pink/butter/lilac pages, a daily featured reminder, and pinned favourites. A random saved lesson appears at the top of the Board each visit. Private notes sync across devices; the public demo saves them in the browser.
- Adds a separate **CP Notebook** with a rotating featured idea, searchable/topic-filtered study cards, and literal code examples. Home also shows one idea below Phil’s-osophy: it rotates on each Home visit or with **Next idea**, and **Read this idea** opens that exact idea’s full explanation in the notebook. It reads the same privacy-filtered generated JSON snapshot, not the private authoring source. See the [local import and preview workflow](docs/cp-notebook.md); importing locally does not update production.
- Tracks an **Eat the Frog** task, notes, quarter-point values, priority quadrants, and live task timers.
- Records completed tasks with category, points, timestamps, duration, and notes.
- Shows today's progress against a configurable daily goal.
- Adds **My 1%**, a compact daily Home check-in: one line for today's improvement and an optional next step for tomorrow, each limited to 140 characters. One editable entry per day, a dated history, and yesterday's next-step reminder keep it brief. Private entries sync to PostgreSQL; demo entries stay in browser storage. No points or streaks are attached.
- Adds live day and milestone countdowns in three original views: Ball Ring, Court Grid, and Clean Bar.
- Adds a **Progress** tab for custom counts and targets, bar/ring/dot-grid styles, decimal steps, quick increments, corrections, daily charts, and a dated change history. Private goals live in PostgreSQL; demo goals stay in browser storage. Floating views use interactive Document Picture-in-Picture when available, read-only video PiP otherwise, or a standard popup that is not always on top. Progress counts do not change task points or focus time.
- Puts a **12-hour daily laptop goal** at the top of the Board, with quick/custom minute additions and a next-block nudge. **See my pattern** opens a dedicated view (without another navigation tab) with editable/deletable dated logs, 7-day/30-day/all-time charts, active days, goal days, and fair same-weekday week comparisons. The Board baseline excludes today's partial time and needs at least three completed tracked days. Zero-minute gaps stay visible from the first recorded day. Private logs are database-backed; demo logs stay in browser storage. The Winter Arc bar is no longer shown; existing task history and settings are preserved.
- Saved **Focus sessions can optionally count toward laptop time**, using an unchecked finish-form option or a saved-session button. Only completed whole minutes are copied, on the Focus log's saved date. Each session can be imported once, including across retries, edits, and deletion; deleted imports are not restored by retrying. This is a snapshot, so later Focus edits/deletion do not silently change the laptop log. Manually logged overlapping time cannot be detected: only import a session if you have not already logged those minutes. No automatic imports or device monitoring.
- Includes an Eisenhower Matrix, category/date-filterable log, points dashboard, streaks, consistency map, category rankings, and all-time/category charts.
- Includes a refresh-safe **Focus Room** with stopwatch, 10/25/50/90-minute presets, and custom 1–720-minute countdowns that never log more than their chosen duration, plus pause/resume, an optional always-on-top floating timer, optional tags and focus-quality notes, editable/deletable session logs, Day/Week/Month/All Time charts, and a compact preview in Analytics.
- Focus countdowns have a browser-local **Sound at 0:00** switch and **Test sound** button. A short chime is scheduled through Web Audio, cancelled on pause/discard/finish or when muted, and does not repeat at zero. Starting/resuming or testing enables browser audio; after a reload, test it again if prompted. Keep the page open and device unmuted: sleeping, closed, or suspended browsers cannot guarantee an on-time alert. Sound does not change saved session duration or automatically finish a session.
- Laptop time's **Log time** dialog supports any past date, with compact **Today / Yesterday** shortcuts for backdated entries.
- Includes a PostgreSQL-backed expense tracker with exact paise storage, editable/deletable daily entries, Food/Clothes/Transport/Trips/Outings/Home & Rent/Buying Peace/Miscellaneous categories, and Day/Week/Month/All Time analysis.
- Lets you select a point on an all-time chart and jump to that day's log.
- Installs as a standalone Progressive Web App from a supported phone or desktop browser.
- Includes a personal Android wrapper and configurable Home Screen widget for your current Focus task, today's frog, today's score, or a saved countdown.
- Persists a private deployment in PostgreSQL and protects it with a server-side session.

## Choose how to use it

### Just explore

Use the [public demo](https://one-ball-at-a-time.onrender.com/demo). No PIN, account, or installation is required, and your changes stay on your device.

### Make it yours

1. [Fork this repository](https://github.com/Moningi-Srija/one-ball-at-a-time/fork).
2. Rename the categories and protected slots in `app.js`.
3. Change the notebook theme in `style.css`.
4. Run it locally or deploy your fork with its own database and secrets.

This is currently a **single-owner, self-hosted app**, not a multi-user SaaS product. One deployment has one private board and one PIN. If several people need independent accounts on the same deployment, user authentication and user-scoped database records must be added first.

## Run locally

Requirements: Node.js 18+ and PostgreSQL.

```bash
git clone https://github.com/Moningi-Srija/one-ball-at-a-time.git
cd one-ball-at-a-time
npm ci
cp .env.example .env
```

Create a PostgreSQL database, then replace the sample values in `.env`. Start the app:

```bash
npm start
```

Open [http://localhost:8791](http://localhost:8791) for the private app or [http://localhost:8791/demo](http://localhost:8791/demo) for the browser-only demo. The app creates its task state, expense, focus-session, progress-goal/history, migration, and login-session tables on startup.

Progress goal updates use revision checks and retry-safe change IDs, so an interrupted save can be retried without adding twice. A starting count is recorded as a baseline, not new work on the daily chart. History displays the most recent 1,000 entries (and clearly labels truncation); stored history is retained until the whole goal is deleted. Count/target values support two decimal places up to 1 billion; up to 100 goals are supported. This single-owner feature does not add multi-user accounts. A live-site update still requires deployment; local preview edits do not update Render automatically.

Saved increments animate the count and fill, with a small `+step` pop. Milestones at 25%, 50%, 75%, 90%, and 100% get encouraging messages and a brief paper-confetti celebration. Loading a goal, editing its target, and correcting its count do not trigger a celebration. Reduced-motion preferences keep the encouragement but remove movement. No sounds or endless animations are used.

To install it like an app, open **Countdowns** and use **Install app**. On iPhone, use Safari's Share menu and choose **Add to Home Screen**. The PWA is a full-screen version of the website; the repository also includes a native Android shell with a real Home Screen widget.

## Android app and Home Screen widget

The `android/` project opens the live private app at `https://one-ball-at-a-time.onrender.com/`, so it uses the same PostgreSQL-backed board rather than creating a second local copy. It supports Android 8.0 (API 26) and later.

Build a personal debug APK with:

```bash
cd android
./gradlew assembleDebug
```

The APK is written to `android/app/build/outputs/apk/debug/app-debug.apk`. Install it through Android Studio or with `adb install -r app/build/outputs/apk/debug/app-debug.apk`.

After installing:

1. Open **One Ball at a Time** and sign in once.
2. Long-press the Android Home Screen, choose **Widgets**, then choose **One Ball at a Time**.
3. Pick **Working on now** (your active Focus timer), **Today’s frog**, today's score, or one saved countdown, plus Pink notebook, Pink plaid, or Clean paper.
4. Add multiple copies if you want your current work, frog, score, and countdowns visible together. Long-press a placed widget and choose **Reconfigure** to change it.

On Android 8.0–8.1, the launcher does not expose the newer Reconfigure action; remove and add that widget again to choose something different.

The frog widget shows the selected task in a full-width card, marks it done when completed, and opens the Board when tapped. If no frog is chosen, it invites you to choose one. When the widget refreshes after a day or time-zone change, it stops displaying a cached previous-day frog as today's task. Android controls periodic widget refresh timing, so this is not a second-by-second midnight alarm.

**Working on now** follows the label of your active Focus session—not a Top 5 task or a guessed activity. It distinguishes running and paused sessions, clears when you finish or discard the session, and opens Focus when tapped. An unnamed session uses the same neutral label as the app. It shows the reminder **“One task, one sitting.”** The Board and task add/edit form also encourage splitting bundled goals into smaller, finishable tasks; this is guidance, not automatic editing of your task names. The widget shows a last-sync time, not a live second-by-second timer.

The WebView bridge is restricted to the production origin and private root page. It copies only a small widget snapshot—aggregate points, daily target, completed count, day end, countdown display fields, the chosen frog's date/title/completion status, and the active Focus session's label/start time/paused status—into private on-device storage. **Your chosen frog and active Focus task labels are visible on the Home Screen.** It never copies the PIN, session cookie, task/session notes, other task titles, or finished log. Snapshot data is excluded from Android backups and is cleared when the app shows its sign-in screen; widget preferences remain intact.

Local frog edits and Focus actions sync to the widget after a successful save. Returning to the foreground refreshes widget data through the existing authenticated state and active-session reads, without replacing unsaved task-editor fields. There is no background login credential or polling while the app is closed: changes from another device reach the widget when this Android app is opened/foregrounded with a working connection. The footer shows the last-sync time; a refresh failure retains the last confirmed snapshot rather than displaying an unsaved change. After a day/time-zone change, the current-work widget requests a fresh sync instead of calling an old snapshot current work.

Native widget changes require installing a rebuilt APK **and** deploying the matching website bridge changes. Updating only the website does not update an installed APK; editing local files does not deploy the website. Older snapshots remain compatible with existing widget modes; a new task widget asks you to open the updated app/site when its data is not available yet.

Validation: run `npm test` at the repository root, then `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug` in `android/`. Launcher layout and tap behavior should also be checked on an Android device or emulator, especially at narrow sizes and large font settings.

This project currently produces a personal debug APK. A public Play Store release still needs release signing, store assets/policy forms, and a multi-user authentication design if other people will use the hosted private mode.

## Deploy your fork

On Render or another Node hosting provider:

1. Create a PostgreSQL database. It is currently required at server startup even when visitors only use `/demo`.
2. Create a web service from your fork.
3. Use `npm ci` as the build command and `npm start` as the start command.
4. Set these private environment variables:

   - `DATABASE_URL` — your PostgreSQL connection string
   - `ACCESS_PIN` — a strong private passphrase or PIN for the owner view
   - `SESSION_SECRET` — a long random secret, for example from `openssl rand -hex 32`
   - `NODE_ENV=production`
   - `TRUST_PROXY=1` only when the service is behind a trusted reverse proxy (Render is detected automatically)

Never commit `.env`, your database URL, PIN, or session secret. Rotate any secret that has ever been posted or shared.

## Customize it

The main personalization points are intentionally easy to find:

- `CATEGORIES` in `app.js` controls category names, icons, descriptions, default points, and colors.
- `BODY_SLOT_MESSAGES`, `CAREER_SLOT_MESSAGES`, and `CAREER_SLOT_COPY` control the two protected promises.
- `DEFAULT_TARGETS` controls day, week, weekend, and month point goals.
- The variables at the top of `style.css` control the pink-notebook palette.
- `createDemoState()` controls the public demo's sample tasks and history.

Keep private or personally identifying copy out of the demo constants and sample state.

## Data and privacy model

The private app stores eight shared JSON records in PostgreSQL: `active`, `log`, `countdowns`, `targets`, `winterArc`, `goalCalendar`, `reminders`, and `frog`. Goal Calendar and Notes to self saves use a revision check so a stale tab or device cannot silently overwrite newer changes. Expenses use their own normalized PostgreSQL table with integer-paise amounts, calendar dates, database constraints, indexes, and record-level CRUD. Focus sessions use a normalized table with server-authoritative elapsed seconds, atomic lifecycle transitions, a cap that prevents finished countdowns from exceeding their planned duration, and a database guarantee that only one focus session can be running or paused at a time. Login sessions are also stored in PostgreSQL. API routes require an authenticated session, and repeated failed PIN attempts are rate-limited.

The login throttle is intentionally simple and in-memory. It is per server instance and resets when the service restarts; use an edge/platform rate limiter as well if you expect meaningful public traffic.

The demo does not call those private task-state API routes. It uses the browser key `one-ball-at-a-time-demo-v1`; clearing site data removes that demo state. Because `/demo` shares an origin with the private app, use a separate hostname or service if you need a strict infrastructure-level isolation boundary.

## Tests

```bash
npm test
```

The current automated tests cover countdown, expense, and Goal Calendar validation; parameterized persistence; calendar revision conflicts; focus-session validation and lifecycle transitions; concurrency safeguards; timing-safe PIN comparison; and login throttling. Before changing persistence or timer behavior, also test the private and demo routes in a browser.

## Product notes

The dedicated Focus Room enforces one running or paused focus session. The older per-task board timers remain independent and can still run concurrently. The private persistence model is also app-wide rather than user-scoped.

Charts and web fonts are loaded from external CDNs, so those parts need an internet connection.

- [View the product deck as a PDF](docs/one-ball-at-a-time-product-deck.pdf)
- [Download the editable PowerPoint deck](docs/one-ball-at-a-time-product-deck.pptx)

## License and assets

The source code is licensed under the [MIT License](LICENSE). See [ASSET_NOTICE.md](ASSET_NOTICE.md) before redistributing legacy reference images or the product deck.

---

*Pick less. Start sooner. Let momentum prove the task was smaller than the fear.*
