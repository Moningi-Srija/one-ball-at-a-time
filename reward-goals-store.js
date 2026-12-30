const Logic = require('./reward-goals-logic');
const Habits = require('./habits-logic');
const FIELDS = `id, title, target, shape, color, time_zone AS "timeZone", start_date::text AS "startDate",
  baseline_habits AS "baselineHabits", created_at AS "createdAt", revision,
  claimed_at AS "claimedAt", claimed_points AS "claimedPoints", creation_payload AS "creationPayload"`;
const RECORD_CLAIMS = `INSERT INTO reward_claims (reward_id, claim_revision, title, claimed_at, claimed_points)
  SELECT id, revision, title, claimed_at, claimed_points FROM reward_goals WHERE claimed_at IS NOT NULL`;
class RewardGoalError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const checked = result => { if (!result.ok) throw new RewardGoalError(400, result.error); return result.value; };
const iso = value => value == null ? null : new Date(value).toISOString();
const map = row => ({ ...row, target: Number(row.target), revision: Number(row.revision),
  createdAt: iso(row.createdAt), claimedAt: iso(row.claimedAt),
  claimedPoints: row.claimedPoints === null ? null : Number(row.claimedPoints) });
async function initRewardGoalsSchema(client) {
  await client.query(`CREATE TABLE IF NOT EXISTS reward_goals (
    id UUID PRIMARY KEY, title TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
    target NUMERIC(10,2) NOT NULL CHECK (target > 0 AND target <= 1000000),
    shape TEXT NOT NULL CHECK (shape IN ('clock','cake','sports_bra','nails','gift','book','headphones','trip')),
    color TEXT NOT NULL CHECK (color IN ('rose','lavender','mint','apricot','sky')),
    time_zone TEXT NOT NULL, start_date DATE NOT NULL, baseline_habits JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL, revision BIGINT NOT NULL DEFAULT 0 CHECK (revision BETWEEN 0 AND 9007199254740990),
    creation_payload JSONB NOT NULL, claimed_at TIMESTAMPTZ, claimed_points NUMERIC,
    CHECK ((claimed_at IS NULL AND claimed_points IS NULL) OR (claimed_at IS NOT NULL AND claimed_points >= target))
  )`);
  await client.query(`ALTER TABLE reward_goals DROP CONSTRAINT IF EXISTS reward_goals_shape_check;
    ALTER TABLE reward_goals ADD CONSTRAINT reward_goals_shape_check
      CHECK (shape IN ('clock','cake','sports_bra','nails','gift','book','headphones','trip'));
    CREATE TABLE IF NOT EXISTS reward_funding (
      singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
      state JSONB NOT NULL CHECK (jsonb_typeof(state) = 'object')
    )`);
  // No foreign key to the live card: removing a goal must leave its history.
  await client.query(`CREATE TABLE IF NOT EXISTS reward_claims (
    reward_id UUID NOT NULL, claim_revision BIGINT NOT NULL, title TEXT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL, claimed_points NUMERIC NOT NULL, undone_at TIMESTAMPTZ,
    PRIMARY KEY (reward_id, claim_revision, claimed_at)
  );
  ${RECORD_CLAIMS} ON CONFLICT DO NOTHING`);
  // Preserve the existing display order when adding manual ordering. Only new
  // columns are backfilled; later schema initialization never resets a saved order.
  await client.query(`ALTER TABLE reward_goals ADD COLUMN IF NOT EXISTS sort_order INTEGER;
    WITH positions AS (
      SELECT id, (ROW_NUMBER() OVER (ORDER BY created_at DESC, id) - 1)::integer AS position FROM reward_goals
    ) UPDATE reward_goals AS goal SET sort_order=positions.position FROM positions
      WHERE goal.id=positions.id AND goal.sort_order IS NULL;
    ALTER TABLE reward_goals ALTER COLUMN sort_order SET NOT NULL`);
}
function createRewardGoalsStore(pool, now = () => new Date()) {
  async function transaction(action) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // A split affects every active goal. Serialize all reward operations, not
      // just the edited row, using the existing stores' advisory-lock pattern.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('reward-funding'))");
      const rows = await client.query(`SELECT ${FIELDS} FROM reward_goals ORDER BY sort_order, created_at DESC, id`);
      const goals = rows.rows.map(map), saved = await client.query('SELECT state FROM reward_funding WHERE singleton = TRUE');
      const { tasks, marks } = await sources(client);
      const instant = now(), previous = saved.rows[0]?.state;
      const context = { client, goals, marks, instant, funding: Logic.syncFunding(previous, goals, tasks, marks, instant) };
      const result = await action(context);
      if (JSON.stringify(previous) !== JSON.stringify(context.funding)) {
        await client.query(`INSERT INTO reward_funding (singleton,state) VALUES (TRUE,$1::jsonb)
          ON CONFLICT (singleton) DO UPDATE SET state=EXCLUDED.state`, [JSON.stringify(context.funding)]);
      }
      await client.query('COMMIT'); return result;
    }
    catch (error) { try { await client.query('ROLLBACK'); } catch {} throw error; }
    finally { client.release(); }
  }
  async function sources(client) {
    // One statement gives tasks and habits the same MVCC snapshot. Their own
    // stores remain authoritative; this module never changes either source.
    const result = await client.query(`SELECT (SELECT value FROM app_state WHERE key='log') AS tasks,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('date',logged_on::text,'habitId',habit_id,
        'completed',completed,'revision',revision)) FROM habit_checkins), '[]'::jsonb) AS marks`);
    const marks = result.rows[0].marks.map(row => ({ ...row, revision: Number(row.revision) }));
    const valid = Habits.validateMarks(marks);
    if (!valid.ok || !Array.isArray(result.rows[0].tasks)) throw new Error('Reward source data is unavailable.');
    return { tasks: result.rows[0].tasks, marks: valid.value };
  }
  const present = (context, goal) => Logic.presentFunded(goal, context.funding);
  function locked(context, id, input) {
    if (!Logic.uuid(id)) throw new RewardGoalError(400, 'Invalid reward ID.');
    const goal = context.goals.find(g => g.id === id.toLowerCase());
    if (!goal) throw new RewardGoalError(404, 'This reward was removed.');
    if (goal.revision !== input.revision) throw new RewardGoalError(409, 'This reward changed on another device. Reload and try again.');
    return goal;
  }
  return {
    async list() {
      return transaction(async context => {
        const { rows } = await context.client.query(`SELECT title, claimed_at AS "claimedAt", claimed_points AS points,
          undone_at AS "undoneAt" FROM reward_claims ORDER BY claimed_at DESC, claim_revision DESC, reward_id`);
        return { goals: context.goals.map(goal => present(context, goal)), claims: rows.map(row => ({
          title: row.title, points: Number(row.points), claimedAt: iso(row.claimedAt), undoneAt: iso(row.undoneAt),
        })) };
      });
    },
    async transfer(payload) {
      const input = checked(Logic.validateTransfer(payload));
      return transaction(async context => {
        const result = Logic.transferFunding(context.funding, context.goals, input, context.instant);
        if (!result.ok) throw new RewardGoalError(result.status, result.error);
        context.funding = result.value.funding;
        if (!result.value.replayed) {
          const updated = await context.client.query(`UPDATE reward_goals SET revision=revision+1
            WHERE id=ANY($1::uuid[]) RETURNING ${FIELDS}`, [[input.fromId, input.toId]]);
          const byId = new Map(updated.rows.map(row => { const goal = map(row); return [goal.id, goal]; }));
          context.goals = context.goals.map(goal => byId.get(goal.id) || goal);
        }
        return { goals: context.goals.map(goal => present(context, goal)), transfer: result.value.transfer };
      });
    },
    async reorder(payload) {
      const input = checked(Logic.validateOrder(payload));
      return transaction(async context => {
        const ordered = Logic.reorder(context.goals, input);
        if (!ordered.ok) throw new RewardGoalError(409, ordered.error);
        await context.client.query(`UPDATE reward_goals AS goal SET sort_order=ordered.position::integer - 1
          FROM unnest($1::uuid[]) WITH ORDINALITY AS ordered(id,position) WHERE goal.id=ordered.id`, [input.ids]);
        return ordered.value.map(goal => present(context, goal));
      });
    },
    async create(payload) {
      const input = checked(Logic.validate(payload));
      return transaction(async context => {
        const { client, marks, instant, goals } = context;
        const existing = goals.find(goal => goal.id === input.id);
        if (existing) {
          if (!Logic.sameCreate(input, existing.creationPayload)) throw new RewardGoalError(409, 'This reward ID was used for different details.');
          return present(context, existing);
        }
        if (goals.length >= Logic.MAX_GOALS) throw new RewardGoalError(409, `Keep up to ${Logic.MAX_GOALS} rewards.`);
        const start = Logic.startDetails(input.timeZone, marks, instant);
        const result = await client.query(`INSERT INTO reward_goals
          (id,title,target,shape,color,time_zone,start_date,baseline_habits,created_at,creation_payload,sort_order)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,
            (SELECT COALESCE(MAX(sort_order),-1)+1 FROM reward_goals)) RETURNING ${FIELDS}`,
        [input.id,input.title,input.target,input.shape,input.color,input.timeZone,start.startDate,JSON.stringify(start.baselineHabits),start.createdAt,JSON.stringify(input)]);
        return present(context, map(result.rows[0]));
      });
    },
    async edit(id, payload) {
      const input = checked(Logic.validate(payload, 'edit'));
      return transaction(async context => {
        const { client } = context, goal = locked(context, id, input);
        if (goal.claimedAt) throw new RewardGoalError(409, 'Undo the claim before editing this reward.');
        const result = await client.query(`UPDATE reward_goals SET title=$2,target=$3,shape=$4,color=$5,revision=revision+1
          WHERE id=$1 RETURNING ${FIELDS}`, [id,input.title,input.target,input.shape,input.color]);
        return present(context, map(result.rows[0]));
      });
    },
    async claim(id, payload, undo = false) {
      const input = checked(Logic.validate(payload, 'action'));
      return transaction(async context => {
        const { client } = context, goal = locked(context, id, input);
        const current = present(context, goal);
        if (!undo && !current.ready) throw new RewardGoalError(409, 'Keep going—this reward has not reached its target yet.');
        if (!!goal.claimedAt === !undo) return current;
        const timestamp = context.instant.toISOString();
        if (undo) {
          const receipt = await client.query(`UPDATE reward_claims AS receipt SET undone_at=$2 FROM reward_goals AS goal
            WHERE goal.id=$1 AND receipt.reward_id=goal.id AND receipt.claim_revision=goal.revision
              AND receipt.claimed_at=goal.claimed_at AND receipt.undone_at IS NULL`, [id, timestamp]);
          if (receipt.rowCount !== 1) throw new Error('The reward claim receipt is missing. Nothing was changed.');
        }
        const result = await client.query(`UPDATE reward_goals SET claimed_at=$2,claimed_points=$3,revision=revision+1 WHERE id=$1 RETURNING ${FIELDS}`,
          [id,undo ? null : timestamp,undo ? null : current.earned]);
        if (!undo) await client.query(`${RECORD_CLAIMS} AND id=$1`, [id]);
        return present(context, map(result.rows[0]));
      });
    },
    async remove(id, payload) {
      const input = checked(Logic.validate(payload, 'action'));
      return transaction(async context => {
        locked(context, id, input);
        await context.client.query('DELETE FROM reward_goals WHERE id=$1', [id]);
        return { ok: true };
      });
    },
  };
}
module.exports = { initRewardGoalsSchema, createRewardGoalsStore, RewardGoalError };
