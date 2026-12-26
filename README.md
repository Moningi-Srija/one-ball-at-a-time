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
- Adds **Daily habits** below My 1%: Protein intake, Take a bath, Go for a walk, Sit down at my laptop, and CP sitting (at least 2 hours in the day; breaks are fine). Each habit earns points independently: **Walk +1**, **CP +1**, and **Protein, bath, and laptop +0.25 each**, at most **2.75 bonus points per day**. Bonuses are derived from saved check-ins, so unticking removes only that habit's points and reticking restores them without duplication. Existing check-in history is preserved and scored with the same weights; past-date corrections affect that day's score. Bonus points appear in Home, Dashboard, Analytics, the read-only bonus rows in Log, and the existing score widget on sync; they never create task completions or Focus/laptop minutes. CP bonuses count under the existing career category; the other habits use the score-only Daily habit bonus category. Private check-ins use PostgreSQL with per-habit/day revision checks; the demo stays in browser storage. Each new local day starts unchecked without deleting history. Deploying the website update enables this in the existing Android app; no APK change is needed.
- Adds live day and milestone countdowns in three original views: Ball Ring, Court Grid, and Clean Bar.
- Adds a **Progress** tab for custom counts and targets, bar/ring/dot-grid styles, decimal steps, quick increments, corrections, daily charts, and a dated change history. Private goals live in PostgreSQL; demo goals stay in browser storage. Floating views use interactive Document Picture-in-Picture when available, read-only video PiP otherwise, or a standard popup that is not always on top. Progress counts do not change task points or focus time.
- Adds **Rewards**, separate from manual Progress trackers: name a treat, set a points target, and choose a clock, lava cake, pink racerback sports bra, gift, book, headphones, or suitcase figure. New saved task points and eligible habit bonuses are split equally between rewards still filling. Fully funded rewards leave the split, including partway through an award. A persistent allocation ledger prevents refreshes, new goals, edits or removals from reusing old points; daily scores are unchanged. Fractional splits use hundredths with rotating remainders. Existing shared-points preview balances migrate once as clearly labelled carry-over; only future points use the equal split. Old tasks and already-checked habits are excluded when a reward starts. Source corrections reverse their saved allocations; claimed receipts remain frozen until unclaimed. Private rewards use authenticated PostgreSQL endpoints, a transaction-wide funding lock, safe creation retries and revision checks; demo rewards remain browser-local. No purchases or expense entries are made, no new APK is needed, and live rollout requires deploying the website update. See [reward funding](docs/reward-funding.md) and [artwork](docs/reward-art.md).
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

### Flexible Time blocks and Android reminders (v1.10)

**Goal Calendar → Time blocks** adds a movable timeline alongside the unchanged month/checklist view. Create a block from a Top 5 task, a goal for that day, or your own title. Drag vertically in five-minute steps, or use **Edit** to change its date, start time and duration (5–720 minutes, ending within the day). Overlaps are allowed and use separate columns. The agenda below the timeline keeps short blocks readable and keyboard-accessible. **Start Focus** uses the existing countdown flow; moving/removing a block does not alter task logs or saved Focus sessions. **Block done** only checks off the block, while finishing its linked task/goal also suppresses its reminders.

Private plans use the existing PostgreSQL `app_state` store under the additive `dayPlan` key, with revision-checked saves to prevent a stale device overwriting a newer plan. The public demo uses its own `one-ball-day-plan-demo-v1` browser storage and never sends phone reminders. Plans retain their saved IANA time zone across devices; it is shown in the Day view. Nonexistent daylight-saving clock times are rejected. The current plan limit is 250 blocks; removing old blocks never deletes Focus history.

In the updated APK, expand **Phone reminders** in Time blocks and choose **Enable on this phone**. Android 13+ needs notification permission. **Allow precise timing** optionally opens Android's Alarms & reminders permission; without it, Android may deliver late. Choose 0/5/10/15-minute heads-ups, quiet hours, and an optional once-daily unfinished-block check-in (off by default). Notifications open the relevant block; block notifications offer **Snooze 10 min**, only while the block still has time remaining. Task titles and spending amounts are hidden in the notification's public lock-screen version. Use **Turn off on this phone** to cancel alerts and background sync; sign-out/session expiry clears them too.

Version 1.10 adds four independent, **off-by-default** nudges in the same settings. **Reading reminder ♡** in CP Notebook and **Spending alert ♡** in Expenses open these settings directly:

- **CP reading:** choose a daily time (initial suggestion 20:00). The server checks enabled CP read marks for that calendar day before notifying. Reading an idea suppresses the nudge; merely opening the notification does not award a point. The previous day's read controls whether the copy mentions continuing a streak or making a fresh start.
- **Unfinished Top 5:** choose a daily time (initial suggestion 18:00). Only distinct unfinished active tasks count, excluding tasks already in the completion log. No backlog is created.
- **A task that's been waiting:** choose an age threshold (default 3 full 24-hour days, adjustable 1–365) and a daily time (initial suggestion 10:00). At most one task is named each day, oldest first. Age uses the original `createdAt`, not when the task was started or last edited. Missing/invalid/future creation times are skipped, not guessed. Finished/removed tasks are excluded on the fresh server check. The notification's **Take it up** action opens and focuses the matching Board card without starting a timer; if it is already gone, the Board says so. Replacing the oldest task does not create a second notification that day.
- **Spending limit:** starts at the owner's chosen **₹400 per day**, editable to any supported rupee amount including paise. The server sums all categories logged with today's expense date, and sends a check-in once the total reaches or exceeds that limit. It is not linked to a bank, and past-dated expenses do not count toward today. Successful expense saves/deletes on the phone request an immediate reminder refresh; laptop changes wait for phone sync. A corrected total below the limit removes the alert on the next successful sync.

Daily nudges use the plan's saved time zone and respect quiet hours. CP/Top 5 reminders expire after one hour (or midnight, whichever comes first); spending alerts are checked at each successful sync during non-quiet hours until that day ends. IDs are stable for each kind/day, so changing a time, amount or limit does not repeatedly notify on the same phone while its reminder history is retained. Each phone keeps its own delivery history; clearing app data or turning reminders off resets it. The ₹400 spending limit is prefilled, but its alert still needs opt-in. CP content, existing marks, expenses and task logs are never rewritten by reminders. Native taps use fixed destinations: CP Notebook, Board, or today's Expenses.

The v1.10 APK requests `/api/day-plan/reminders?v=2`; older APKs still receive the original v1 block/summary-only response. The new client also accepts v1 during a staged rollout. Settings retain the existing revision-checked day-plan save path, and data preparation stays server-side: CP store for read dates, expense database aggregate for spending, a pure projection for the notification payload. No private CP content, expense notes or new credentials are transmitted to Android.

This is **native scheduled notification support, not FCM/web push**. The phone checks the server using its existing WebView session cookie, without storing the PIN or introducing a new token. A network-constrained Android job requests sync roughly every 15 minutes, and app foregrounding/saving a plan requests a refresh. Android controls timing; Doze, force-stop, disabled permissions and battery restrictions can delay or prevent delivery. Last-minute laptop edits/new blocks may not reach the phone immediately—open the phone app to sync. Every delivery (including snooze) re-fetches the current plan before notifying, so a moved/completed/deleted block does not alert from stale cached data. If offline or the server cannot be verified, that alert is skipped; ordinary background sync can recover future alerts. No continuously running foreground service, FCM project or third-party push service is used.

Both the matching **website deployment and a newly installed APK** are required. A locally built APK alone cannot make the not-yet-deployed reminder endpoint or Day view appear on the live site. Native notification permission dialogs, real-device background delivery, reboot and manufacturer battery behavior still require phone QA; JVM tests and desktop previews are not substitutes for that check.

Repeatable isolated persistence smoke test (never run against a personal/production database): initialize an empty temporary cluster at `/private/tmp/oneball-day-plan-qa.XXXXXX`, listen only on that directory's Unix socket at port 55437, then run `node scripts/check-day-plan-postgres.js /private/tmp/oneball-day-plan-qa.XXXXXX`. The script refuses non-matching paths and non-empty clusters, ignores `.env`, and checks persisted round-trips, concurrent-edit conflicts, reminder projections, and preservation of unrelated state.

Reminder query integration tests use the existing disposable CP test cluster convention: `CP_TEST_PG_SOCKET=/private/tmp/cp-sync-db.XXXXXX node --test daily-nudges-db.test.js`. They use transaction-scoped temporary tables and roll back all fixtures. Without that explicit socket, this test is skipped. Run `npm test` and Android `./gradlew --offline :app:testDebugUnitTest :app:lintDebug :app:assembleDebug` for projection, validation, compatibility and APK checks; actual delivery still needs phone QA.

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
3. Pick a separate widget directly: **Top 5 tasks**, **Focus → Frog**, **Life lived today**, **Today’s frog**, **Today’s 1%**, **Countdown**, **Progress tracker**, **Phil’s notes**, **Today’s study plan**, **Focus time today**, or **Spending today / this week / this month / all time**. Countdown and Progress need a setup screen to choose a saved item; the others each keep their own fixed purpose.
4. Add multiple copies to keep tasks, points, intentions, and events visible together. **Custom widget** is the original configurable entry, retained for existing installations and alternate Pink plaid/Clean paper styles. Countdown and Progress also support those paper styles. Progress offers a bar/ring choice; Countdown can hide its title.

On Android 8.0–8.1, the launcher does not expose the newer Reconfigure action; remove and add a configurable widget again to choose something different. Fixed-purpose entries do not require reconfiguration. A Countdown widget whose saved event was removed opens the countdown chooser when tapped.

The frog widget shows the selected task in a full-width card, marks it done when completed, and opens the Board when tapped. If no frog is chosen, it invites you to choose one. When the widget refreshes after a day or time-zone change, it stops displaying a cached previous-day frog as today's task. Android controls periodic widget refresh timing, so this is not a second-by-second midnight alarm.

**Focus, then frog** follows the label of your active Focus session—not a Top 5 task or a guessed activity. It distinguishes running and paused sessions and opens Focus when tapped. Once a successful sync confirms no active session (including after finishing or discarding), the same widget shows today's frog and opens the Board instead. A completed frog stays marked done; with no frog selected, it invites you to choose one. Unknown, stale, or signed-out Focus data requests a sync rather than guessing that no session is active. An unnamed session uses the same neutral label as the app. While showing Focus, it displays **“One task, one sitting.”** The Board and task add/edit form also encourage splitting bundled goals into smaller, finishable tasks; this is guidance, not automatic editing of your task names. The widget shows a last-sync time, not a live second-by-second timer.

The **Custom widget** entry defaults to **Focus, then frog**. Existing **Working on now** widgets gain the fallback after installing the updated APK. Existing score, frog-only, and countdown selections remain intact. The new dedicated providers choose their mode from their registered component, so a launcher skipping setup cannot turn a **Life lived today** widget into a frog. All fifteen providers share the same storage, renderer and refresh lifecycle.

**Top 5 tasks** (v1.6) is a resizable 4×4 pink notebook list of up to five active task titles, numbered in saved task order, with `▶` for tasks whose Board timer has started. This marker is not the separate Focus-session timer. Empty places show a dash, and tapping anywhere opens the Board; it never completes or deletes a task directly. Long titles wrap to two lines and may be shortened on a small widget—open the Board for the full title. Tasks remain visible across midnight because active tasks carry over until finished or removed. The footer uses the active list's own last-successful-sync time, not a timestamp from an unrelated widget update. This needs both the v1.6 APK and the updated website bridge deployed; an older website displays a sync prompt. No database migration is needed.

**Today’s 1%** shows the same **Today’s intention** as My 1%: yesterday’s saved `nextStep`, not today’s `improved` reflection or the plan for tomorrow. It opens the Board when tapped. No previous-day plan means an explicit empty state, not an older borrowed goal. The card dates its text because Android can delay widget refreshes; after a refresh across midnight or a time-zone change, stale content requests a new sync. The 140-character line is shown literally, never interpreted as HTML. This widget needs the v1.5 APK **and this updated website bridge deployed**; installing the APK alone against an older website shows a sync prompt. No database migration is required.

The four additional v1.7 widgets use the same pink notebook styling and saved website data:

| Widget | Default size | Content and tap behavior |
| --- | --- | --- |
| Progress tracker | 4×2 | Choose a saved tracker and bar or ring. Shows its count/target and unit; tap opens that tracker's count editor. Deleted trackers open the chooser. No direct background increments. |
| Phil’s notes | 4×3 | Rotates through all saved Notes to Self, not just pinned notes. **Next note** rotates immediately using the cached collection; automatic rotation advances in four-hour windows when Android refreshes. Long notes show an excerpt; tap opens the full note. |
| Today’s study plan | 4×4 | Today's Goal Calendar checklist, unfinished items first, up to five rows and an overall completed/total count. Extra items are counted. Tap opens today's calendar to check off goals; it is separate from active Top 5. |
| Focus time today | 2×2 | Today's finished-session minutes and count, using the same logged date and countdown cap as Focus analytics. Running/paused timers are not counted. Tap opens the day view of Focus. |

All four are resizable; actual grid dimensions depend on the launcher. Study Plan and Focus Time request a fresh sync after a day/time-zone change instead of labelling yesterday's data as today's. Progress and notes keep their own dated, last-confirmed contents. These widgets require the v1.7 APK **and the updated website bridge deployed**. An older website cannot provide their new fields; no database migration is needed.

**Expense widgets (v1.8)** add four separate, resizable 2×2 entries: **Spending today**, **Spending this week**, **Spending this month**, and **Spending all time**. Each shows the saved INR total and entry count across all categories; tapping opens that period in Expenses with its category filter cleared. Weeks start Monday, months are calendar months, and ranges match the website analytics (including any future-dated entries inside that range). Totals use integer paise, not floating-point rupee addition. Creates, edits, deletes and foreground refreshes update only confirmed data; failed reads retain the previous synced total rather than inventing ₹0. Daily/weekly/monthly cards request a fresh sync after a day or timezone change; all-time retains its last-confirmed total and timestamp. Only totals/counts cross the native bridge, never individual expense records, categories or notes. Both the v1.8 APK and its matching website update are required. This adds no backlog, new task list or database migration.

The WebView bridge is restricted to the production origin and private root page. It copies only a small widget snapshot—aggregate points, daily target, completed count, day end, countdown display fields, the chosen frog's date/title/completion status, the active Focus session's label/start time/paused status, today's saved intention text/date, up to five active task titles/started markers, tracker display/count fields, saved Notes to Self text, today's goal titles/checkmarks and totals, and today's aggregate finished focus seconds/count—into private on-device storage, with collection-specific sync times. **These selected titles, reminders and your saved 1% intention are visible on the Home Screen.** It never copies the PIN, session cookie, task/session/countdown notes, individual finished-session history, reflection history, or unsaved drafts. Snapshot data is excluded from Android backups and is cleared when the app shows its sign-in screen; widget preferences remain intact.

Local active-task edits, frog edits, Focus actions, and 1% intentions sync to the widget after a successful save. Active-task saves are serialized like frog saves; a pending/newer save blocks an older foreground response, and failed saves cannot publish unsaved task titles through another widget update. The daily-growth module projects only the saved intention after validated loads/saves and day rollover, using the same previous-day lookup as its on-screen card. Returning to the foreground refreshes widget data through the existing authenticated state, active-session and daily-growth reads, without replacing unsaved editor fields. Widgets do not poll while the app is closed: changes from another device reach the widget when this Android app is opened/foregrounded with a working connection. The separate, opt-in Day view reminder service described above does check the server in the background; it does not refresh widgets. The footer shows the last-sync time; a refresh failure retains the last confirmed data rather than displaying an unsaved change. After a day/time-zone change, the frog, current-Focus and intention widgets request a fresh sync instead of calling old data current; the Top 5 list retains its dated, last-confirmed active tasks.

The new collections update after confirmed saves/deletes and on authenticated foreground refreshes. They reuse existing Progress, Notes to Self, Goal Calendar and Focus data rather than adding a second database. Collection reads cannot overwrite a newer confirmed save or restore data after sign-out. Focus totals do not add ongoing timer seconds. Notes, plan and tracker content is rendered literally, not as HTML.

Native widget changes require installing a rebuilt APK **and** deploying the matching website bridge changes. Updating only the website does not update an installed APK; editing local files does not deploy the website. Older snapshots remain compatible with existing widget modes; a new widget asks you to open the updated app/site when its data is not available yet. Install as an update over the existing app, not by uninstalling it first.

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
