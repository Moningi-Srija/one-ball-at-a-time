# Equal reward funding

New task and habit points are split once between unclaimed rewards below their target. With three active rewards, 12 points gives 4 to each. If one fills partway through an award, the remainder is split between the others. Claimed or fully funded rewards do not receive more. Points earned when nothing is filling are not banked for future goals. This allocation never changes daily task/habit scores, creates an expense, or buys anything.

The shared pure functions in `reward-goals-logic.js` power both the browser demo and PostgreSQL store. The store reads source tasks and habits in one database snapshot and serializes every reward operation with a transaction-wide advisory lock. It saves a singleton `reward_funding` ledger containing source IDs, their allocated portions, per-goal balances and a rotating fractional remainder cursor. The existing task and habit stores remain authoritative and unchanged. This follows the progress store's transactional allocation/event precedent, without adding a dependency from a lower-level store to the UI or routes.

## Important cases

- **New goal:** settle prior work before creating it; it starts at zero. It cannot take old points away from another reward.
- **Edit:** target/title/art changes do not redistribute saved allocations. Lowering a target below its balance makes it ready but does not transfer excess elsewhere. Raising it resumes future funding.
- **Remove:** existing allocations remain recorded as historical references; they are not donated to remaining goals. Only future points split between the remaining goals.
- **Corrections:** settle all deleted/unticked/reduced sources before distributing new points. Reverse the source's latest allocated portions, never another source's credits. Source IDs prevent duplicates across refreshes. Changing a task's completion time reverses and reevaluates that source's eligibility.
- **Claim:** freeze the displayed receipt; later source corrections still update the underlying allocation. Undoing the claim reveals the corrected balance. This is a personal motivational tracker, not a financial balance or accounting system.
- **Fractional points:** integer hundredths conserve points. The last hundredth rotates, so a 0.25-point split may read 0.09 / 0.08 / 0.08, with the next rounding remainder going to another goal.
- **No offline progress loss:** the next Rewards load reconciles saved work; create/edit/claim/remove also reconcile before changing membership or capacity.

## Reward history

Every successful claim records the reward's title, points and claim time as a separate receipt. Removing the card or editing it after an undo doesn't rewrite that snapshot. Undo keeps the receipt and marks it undone; claiming again adds a new receipt. Claim state and receipt changes use the same transaction (one storage write in the demo), and revision checks prevent duplicate claims from competing devices. Claim history does not participate in point allocation.

Startup backfills receipts for existing claimed cards without duplicating them. The demo backfills from its existing local data. Claims deleted or undone before this history existed are not reconstructable. The authenticated reward collection returns claim history newest first alongside the live cards.

## Point transfers

Choose **Transfer points** on a reward with available points. The dialog lets you choose the source and destination, enter a positive amount with up to two decimal places, and check both resulting balances before saving. Only unclaimed rewards can give or receive points. A transfer cannot overdraw the source or take the destination above its target. A fully funded but unclaimed source can give points and resume receiving future equal shares.

`POST /api/reward-goals/transfers` is authenticated. The browser and demo call the shared `validateTransfer` / `transferFunding` logic; PostgreSQL reuses the existing reward advisory-lock transaction. Each request has a stable UUID and both goal revisions. The funding ledger stores the receipt under `transfers`, and both revisions increment atomically with the move. Exact retries return the existing receipt and current balances without applying twice. Stale competing requests fail rather than overwrite another device. No task, habit, expense, or daily-score record is written.

Transferred points keep their original task/habit source: the existing allocation portions change owner, and the task/habit/carry breakdown moves with them. Later source corrections therefore follow the points, including through chained transfers. Legacy carry-over is grouped by original allocation before its first transfer; each original bucket is rounded once during corrections, so subdividing it cannot manufacture hundredths. Claimed receipts remain frozen under the existing rules, and undoing a claim reveals the corrected balance. Historical transfer receipts are retained for idempotency even after a goal is removed.

## Local preview migration

The earlier local preview credited the same points to every goal. Its first upgrade keeps those existing balances as labelled carry-over, rather than silently dividing or resetting them. Their original source links are retained so deletions and unticks still correct them. The new split applies only to points added after migration. Existing claimed receipts, goal IDs, creation dates and revisions are preserved. The demo retains `one-ball-reward-goals-demo-v1` and adds a `funding` field; no storage is cleared.

Database initialization expands the reward shape constraint and adds `reward_funding`. It does not modify task, habit, focus or expense records. On first authorized reward access, existing reward balances migrate transactionally. New installs baseline existing work before the first goal is created.

## Manual card order

Pull a card's grip to move it within active rewards or the collected shelf. Touch dragging supports edge scrolling; clicking the grip reveals up/down buttons, and keyboard users can focus it and press the arrow keys. Cancel a drag with Escape. Editing or claiming a reward retains its saved position; new rewards append at the end.

The authenticated `PATCH /api/reward-goals/order` accepts the complete `ids` order and `previousIds` snapshot. It uses the same advisory-locked store transaction as other reward actions, rejects stale lists, and accepts identical retries. PostgreSQL stores `sort_order` separately from task progress, goal revisions, and funding. The additive migration backfills only missing positions in the previous display order, never resets a saved order, and changes no source records. Demo mode persists array order under its existing storage key. Both use shared validation and conflict logic; allocation continues to use stable goal IDs, never display positions.

## Checks

`node --test reward-goals.test.js reward-transfers.test.js` covers split conservation, completion overflow, fractional fairness, membership/target changes, corrections, migration, transfers, retries and browser persistence. `CP_TEST_PG_SOCKET=<isolated test socket> node --test reward-goals-db.test.js` covers concurrent devices, idempotent creates/transfers, stale revisions, claims, deletion and new-goal isolation on disposable PostgreSQL data.
