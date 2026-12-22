package com.moningi.oneballatatime.planner

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class PlannerSnapshotTest {
    private val now = 1797859800000L
    private fun event() = JSONObject().put("id", "block:1:123:5").put("kind", "block").put("blockId", "1")
        .put("dueAt", now + 60_000).put("expiresAt", now + 40 * 60_000).put("lateUntil", now + 10 * 60_000)
        .put("title", "One CP problem 💗").put("body", "19:00 · 40 minutes")
    private fun snapshot(e: JSONObject = event()) = JSONObject().put("version", 1).put("generatedAt", now)
        .put("timeZone", "Asia/Kolkata").put("quietStart", 1320).put("quietEnd", 480)
        .put("events", JSONArray().put(e))

    @Test fun acceptsBoundedServerSnapshot() {
        val result = PlannerSnapshot.parse(snapshot().toString(), now)!!
        assertEquals("One CP problem 💗", result.events.single().title)
    }
    @Test fun rejectsInvalidAndStaleSnapshots() {
        for (s in listOf(snapshot().put("version", 3), snapshot().put("generatedAt", now - 600_000),
            snapshot().put("timeZone", "invalid"), snapshot().put("quietStart", 1440),
            snapshot(event().put("title", "x".repeat(161))), snapshot(event().put("kind", "arbitrary")),
            snapshot(event().put("blockId", JSONObject.NULL)), snapshot(event().put("expiresAt", now)),
            snapshot().put("events", JSONArray().put(event()).put(event())))) {
            assertNull(PlannerSnapshot.parse(s.toString(), now))
        }
    }
    @Test fun deliveredAndExpiredEventsDoNotNotifyAgain() {
        val e = PlannerSnapshot.parse(snapshot().toString(), now)!!.events.single()
        assertEquals(e.dueAt, PlannerDelivery.nextAt(e, false, null, now))
        assertNull(PlannerDelivery.nextAt(e, true, null, now))
        assertNull(PlannerDelivery.nextAt(e, false, null, e.lateUntil))
        assertNull(PlannerDelivery.nextAt(e, true, now + 600_000, e.expiresAt))
    }
    @Test fun snoozeCanExtendPastInitialAlertWindowButNotPastBlockEnd() {
        val e = PlannerSnapshot.parse(snapshot().toString(), now)!!.events.single()
        assertEquals(now + 20 * 60_000, PlannerDelivery.nextAt(e, true, now + 20 * 60_000, now + 12 * 60_000))
        assertNull(PlannerDelivery.nextAt(e, true, e.expiresAt, now))
    }
    @Test fun quietHoursUsePlanZoneNotPhoneZone() {
        val s = PlannerSnapshot.parse(snapshot().toString(), now)!!
        assertTrue(s.isQuiet(java.time.Instant.parse("2026-12-21T17:30:00Z").toEpochMilli()))
        assertFalse(s.isQuiet(java.time.Instant.parse("2026-12-21T12:30:00Z").toEpochMilli()))
        assertFalse(s.copy(quietStart = 0, quietEnd = 0).isQuiet(now))
    }
    @Test fun dailyNudgesNeedV2AndOpenOnlyTheirFixedDestinations() {
        for ((kind, target) in listOf("cp-reading" to "cp-notebook", "pending-tasks" to "board", "spending-limit" to "expenses-day")) {
            val e = event().put("kind", kind).put("blockId", JSONObject.NULL)
            if (kind == "spending-limit") e.put("dueAt", now)
            assertNull(PlannerSnapshot.parse(snapshot(e).toString(), now))
            val parsed = PlannerSnapshot.parse(snapshot(e).put("version", 2).toString(), now)!!.events.single()
            assertEquals(target, parsed.targetTab)
            assertNull(PlannerDelivery.nextAt(parsed, true, now + 600_000, now))
            assertNull(PlannerSnapshot.parse(snapshot(e.put("blockId", "not-a-block")).put("version", 2).toString(), now))
        }
    }
    @Test fun spendingThresholdIsImmediateDespiteSmallServerClockSkew() {
        val e = event().put("kind", "spending-limit").put("blockId", JSONObject.NULL).put("dueAt", now + 60_000)
        val raw = snapshot(e).put("version", 2).put("generatedAt", now + 60_000)
        val parsed = PlannerSnapshot.parse(raw.toString(), now)!!.events.single()
        assertEquals(now, PlannerDelivery.nextAt(parsed, false, null, now))
        assertNull(PlannerDelivery.nextAt(parsed, true, null, now))
        assertNull(PlannerSnapshot.parse(raw.put("generatedAt", now).toString(), now))
    }
    @Test fun waitingTaskRequiresABoundedIdAndDoesNotAllowSnooze() {
        val e = event().put("kind", "waiting-task").put("blockId", JSONObject.NULL).put("taskId", "os-notes")
        assertNull(PlannerSnapshot.parse(snapshot(e).toString(), now))
        val raw = snapshot(e).put("version", 2)
        val parsed = PlannerSnapshot.parse(raw.toString(), now)!!.events.single()
        assertEquals("board", parsed.targetTab); assertEquals("os-notes", parsed.taskId); assertEquals("Take it up", parsed.actionLabel)
        assertNull(PlannerDelivery.nextAt(parsed, true, now + 600_000, now))
        for (id in listOf(JSONObject.NULL, "", "x".repeat(101), "bad\nvalue")) {
            assertNull(PlannerSnapshot.parse(snapshot(e.put("taskId", id)).put("version", 2).toString(), now))
        }
        assertNull(PlannerSnapshot.parse(snapshot(event().put("taskId", "not-a-waiting-task")).put("version", 2).toString(), now))
    }
}
