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
        for (s in listOf(snapshot().put("version", 2), snapshot().put("generatedAt", now - 600_000),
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
}
