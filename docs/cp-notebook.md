# CP Notebook: one master, one generated website snapshot

The master remains outside this repository at:

- `/Users/srija/Documents/CP-Notebook-Draft/cp-notes.json`
- `/Users/srija/Documents/CP-Notebook-Draft/cp-notes.schema.json`
- `/Users/srija/Documents/CP-Notebook-Draft/cp-notes-preview.html` (readable authoring preview, not deployed)

## Discovery reader

The CP tab opens with one discovery card: recall the key idea, reveal the exact
imported takeaway, then optionally open the complete explanation/code/source.
“Another idea” resets the reveal and avoids repeating IDs until the current mix
has been explored. Search, topic chips, the topic dropdown and the Saved view
filter both the deck and the full-width reading collection. Home's rotating
reminder remains independent; its Read action opens the exact idea fully.

Saved cards in the signed-in private app sync through the existing PostgreSQL
database, together with reading and understanding marks. Only stable IDs and
dates are stored; no note text is copied. The motion preference stays local to
each browser. The public demo stays browser-local and never reads or writes
private progress. Missing/archived IDs never produce cached cards.

Motion is interaction-triggered (deck entrance, reveal, save feedback, reading
expansion and reading marks), with no automatic card rotation or timed tests. The Motion
button disables CSS/JS motion and cancels active animations; device reduced-motion
settings take precedence. Notes use the existing safe text/code renderer and keep
their review warnings. The master, importer and content schema are unchanged.

Design references: [low-stakes recall with feedback](https://openlearning.mit.edu/mit-faculty/research-based-learning-findings/retrieval-practice-testing-effect),
[motion for state changes and feedback](https://www.nngroup.com/articles/animation-purpose-ux/),
and [user control / reduced motion](https://web.dev/learn/accessibility/motion).
These inform the interaction, not a claim that this interface has been proven to
improve retention for this particular notebook.

## CP bookshelf and reading progress

Each topic becomes a book with unique ideas read / total and a separate
understood count. Select a book to explore that topic; expand the shelf to see
all topics. Ideas can belong to multiple books without multiplying earned points.
The shelf styling takes inspiration from the interactive bookshop concept in
[SmartDuke Marginalia](https://smartduke.studio/demo/marginalia), not its assets or code.

- **Read it · +1** awards one CP point per stable idea ID per local calendar day.
  Opening, revealing, saving or changing wording never awards a point. Rereading
  on a different day can count again. Undo removes only today's reading mark.
- **Got it** is a reversible self-assessment, separate from reading and points.
  It does not approve a technical claim or remove a `needs-review` warning.
- CP points stay separate from the app's task/daily-goal score.
- A streak counts consecutive days with at least one reading mark. Yesterday's
  streak remains current while today is still unfinished. A missed day resets
  the current streak, not total points, best streak or the bookshelf.
- Day boundaries follow the device's calendar timezone. Focus/visibility changes,
  storage events and a midnight check refresh the displayed progress.

The signed-in private app shares reading marks, saved ideas and Got it marks
across the laptop, phone browser and Android WebView. Points and streaks are
derived from the shared reading history, not separately incremented counters.
Historical points retain retired IDs, but retired cards never reappear and
understood/shelf counts use only the current imported collection.

### Preserving existing browser progress

After deploying this update, **open the signed-in private app once in every
browser/device that has old progress**. Do not clear its storage before that.
Each browser freezes a migration backup, then imports its existing reads,
understood marks and saved IDs in retryable batches. Imports merge missing marks;
they do not replace the database. The same ID/day counts once even if several
devices import it. An intentional Undo/unsave in the database takes precedence
over an older browser's import, so removed marks are not resurrected.

Original `one-ball-cp-learning-v1:private:` keys and the old saved-ideas preference
are kept intact as a backup. `one-ball-cp-cloud-migration-v1:private` records the
frozen import and its completion. A lost response or interrupted batch can retry
safely. A storage failure blocks migration rather than discarding existing data.
Once imported successfully, clearing browser storage does not delete DB progress.
Old progress on a device that has not opened the update cannot be imported yet.

The demo still uses `cp-learning.js`'s localStorage store in the separate `demo`
namespace; clearing demo storage loses only demo marks. It never migrates into
the private database.

### Sync behavior and implementation

- Private syncing starts only after authentication, and stops/clears visible
  private progress on sign-out. All three progress API routes require auth.
- Opening CP Notebook, returning to the window, coming online or pressing
  **Sync** refreshes progress. While the tab is visible, it also refreshes every
  30 seconds. This is polling, not instant server push.
- Writes require a confirmed server response; offline/failed writes do not award
  points or pretend a mark was saved. Use Retry sync, then retry the action.
- Per-mark revisions protect against stale devices overwriting a newer change.
  A conflict refreshes progress and asks the user to retry. Duplicate desired
  states are idempotent. Disabled marks remain as migration-safe tombstones.
- `cp-notebook.js` renders and coordinates the UI; `cp-progress-sync.js` owns
  browser migration and request sequencing; `cp-sync-logic.js` validates the
  shared protocol. `cp-progress-routes.js` handles authenticated HTTP requests;
  `cp-progress-store.js` owns parameterized, transactional PostgreSQL operations.
  `db.init()` adds the tables under the app's existing schema lock.
- The model follows this app's existing single-owner PIN architecture, not a
  multi-user service. Separate user accounts would require explicit ownership
  columns and authentication changes before sharing this database between users.

The integration test uses only a disposable local PostgreSQL Unix socket when
`CP_TEST_PG_SOCKET` is set to a `/private/tmp/cp-sync-db.*` directory; it never
uses the app's `DATABASE_URL`. Normal `npm test` skips that integration test.

The study chat edits only the master JSON. The website reads the generated
`data/cp-notes.public.json`; do not hand-edit that file or maintain a second set
of cards in JavaScript. There is no Notion connection; runtime database writes
store reading progress only, not the master study content.

## Preview and publication boundary

Importing creates a **local snapshot**. It does not commit, push, deploy, or
publish anything. Publishing a new snapshot needs the owner's approval,
including approval to make the filtered study content public.
The generated snapshot is designed for public delivery and is shared by the
private app and public demo; it contains no owner-only ideas.

## Repeatable update workflow

From the website repository:

```sh
npm ci
npm run import:cp -- --source /Users/srija/Documents/CP-Notebook-Draft/cp-notes.json --schema /Users/srija/Documents/CP-Notebook-Draft/cp-notes.schema.json
npm test
git diff --check
git status --short
git diff -- data/cp-notes.public.json
```

For an initial untracked snapshot, `git diff` will not show it; inspect the JSON
and local browser preview directly before staging anything. Start the isolated
demo without loading the private server or database:

```sh
npm run preview:cp
```

Open `http://127.0.0.1:8795/demo?tab=cp-notebook` to inspect the cards. Stop the
preview with Ctrl-C when finished. The website's Refresh button
loads the latest imported snapshot; it **does not read files on your Mac**.

Check whether the local generated file matches the current master without
rewriting it:

```sh
npm run import:cp -- --source /Users/srija/Documents/CP-Notebook-Draft/cp-notes.json --schema /Users/srija/Documents/CP-Notebook-Draft/cp-notes.schema.json --check
```

The check exits 0 if current and 1 if stale or invalid. An unchanged import keeps
its existing timestamp and produces no content diff. A valid changed import is
written atomically. Failed validation or privacy checks leave the last valid
snapshot untouched. The importer never changes the master JSON or its schema.

### Publishing later, only after approval

Once the owner approves publication, commit the code and generated public JSON,
push to the deployment branch, and wait for a successful deployment. Automatic
deployment depends on the service's settings; a Git push alone is not proof that
production updated. After successful deployment, open CP Notebook and Refresh.

There is no separate frontend compilation step for this static JSON, but the new
snapshot **must reach the running service through deployment**. Editing the
master, importing locally, refreshing the live website, or waiting a day cannot
update production by themselves. The Mac's master path is never needed on Render.

## Import contract and privacy

- JSON Schema 2020-12 validation runs before output. The checked-in schema is the
  supported website contract; a future master-schema change requires a deliberate
  importer update, not silent acceptance of unknown fields.
- Every ID must be unique, including archived entries. Keep the same ID when
  changing wording; do not recycle an old ID for an unrelated insight.
- `archived: true` entries are excluded from the generated JSON itself, not
  merely hidden in the page. Archiving removes an existing card on the next
  import and deployment. Missing entries are likewise removed.
- Unarchived `needs-review` entries are included, with their review tag and
  `REVIEW NEEDED:` explanation intact. Cards show a distinct “Needs review”
  badge and caveat reminder; featured ideas also show a warning. Use the
  “Needs review” topic filter to find them. Inclusion is not technical approval.
  A flagged entry without a review explanation fails display validation.
- Only `id`, `title`, `takeaway`, `details`, `tags`, `code`, `language`, and
  `sourceUrl` are emitted. `original` is not published. The original wording
  remains available in the private master and authoring preview.
- The trailing `Original wording provenance:` / `Saved-note sources:` sections
  are removed from details. Unexpected remaining private references in any
  outgoing text/code field fail the import instead of being silently exposed.
- Source links are limited to recognized public problem/article paths on
  LeetCode, Codeforces, AtCoder, Take U Forward, AlgoMonster, and YouTube. Private
  Notion URLs, account/authentication paths, unknown hosts, and credentials are
  omitted. Query strings and fragments are stripped, except a valid YouTube
  video ID; unlisted videos should not be supplied as public sources.
- The importer uses a conservative private-link/identifier check. If it blocks
  a legitimate code constant or reference, review it explicitly rather than
  disabling the safety check for the whole collection.
- The UI must render imported text with text nodes and code in `pre`/`code`,
  never execute it or interpret it as HTML. Mathematical `<` characters,
  indentation, and line breaks remain literal.
- Counts and an import timestamp are the only generated metadata; no local
  source path, Notion page ID, internal citation trail, or authoring metadata is
  included in the browser payload.

The import sanitization is a publication safeguard, not a claim that every
remaining technical idea has been independently reviewed. Tag doubtful material
`needs-review` and explain its caveats in the master; do not remove the flag just
to display a card. Review warnings are public learning content, not private
provenance, and remain subject to the same private-reference checks as other text.
