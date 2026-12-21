package com.moningi.oneballatatime.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class WidgetCollectionsTest {
  private val now = Instant.parse("2026-12-21T06:00:00Z").toEpochMilli()
  private val id = "00000000-0000-4000-8000-000000000001"
  private fun snapshot() = WidgetSnapshot(now, "Asia/Kolkata",
    TodaySnapshot("2026-12-21", 1.0, 25.0, 1, Instant.parse("2026-12-21T18:30:00Z").toEpochMilli()), emptyList())
  private fun payload(key: String, value: Any) = JSONObject(WidgetStore.serializeSnapshot(snapshot())).put(key, value).toString()
  private fun collection(items: JSONArray) = JSONObject().put("syncedAt", now).put("items", items)
  private fun progress() = JSONObject().put("id", id).put("title", "Questions").put("unit", "questions")
    .put("current", 58.25).put("target", 111).put("style", "ring")
  private fun focus() = JSONObject().put("syncedAt", now).put("dateKey", "2026-12-21").put("seconds", 1290).put("count", 2)
  private fun study() = JSONObject().put("syncedAt", now).put("dateKey", "2026-12-21").put("total", 1).put("completed", 0)
    .put("items", JSONArray().put(JSONObject().put("title", "Try one question").put("completed", false)))

  @Test fun newCollectionsAreOptionalAndRoundTripOnlyDisplayFields() {
    val old = snapshot()
    assertEquals(old, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(old)))
    val root = JSONObject(WidgetStore.serializeSnapshot(old))
      .put("progress", collection(JSONArray().put(progress().put("note", "PRIVATE"))))
      .put("philNotes", collection(JSONArray().put(JSONObject().put("id", "a").put("text", "<b>Start</b>\nOne small step 💗").put("createdAt", "PRIVATE"))))
      .put("studyPlan", study().put("history", "PRIVATE"))
      .put("focusToday", focus().put("sessions", "PRIVATE"))
    val parsed = WidgetStore.parseSnapshot(root.toString())!!
    assertEquals(58.25, parsed.progress!!.items[0].current, 0.0)
    assertEquals("<b>Start</b>\nOne small step 💗", parsed.philNotes!!.items[0].text)
    assertEquals(1290L, parsed.focusToday!!.seconds)
    val saved = WidgetStore.serializeSnapshot(parsed)
    assertFalse(saved.contains("PRIVATE"))
    assertEquals(parsed, WidgetStore.parseSnapshot(saved))
  }

  @Test fun confirmedEmptyIsNotAnUnsupportedOldWebsite() {
    val empty = snapshot().copy(progress = WidgetCollection(now, emptyList()), philNotes = WidgetCollection(now, emptyList()),
      studyPlan = StudyPlanSnapshot(now, "2026-12-21", 0, 0, emptyList()), focusToday = FocusTodaySnapshot(now, "2026-12-21", 0, 0))
    assertEquals(empty, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(empty)))
    assertNull(snapshot().progress)
    for (key in listOf("progress", "philNotes", "studyPlan", "focusToday")) assertNull(WidgetStore.parseSnapshot(payload(key, JSONObject.NULL)))
  }

  @Test fun allBoundedCollectionsFitTogetherWithoutDroppingLongUnicodeReminders() {
    val full = snapshot().copy(
      countdowns = List(100) { CountdownSnapshot("c$it", "💗".repeat(60), "🎯", "#C0376A", "ball-ring", now, now + 86_400_000) },
      progress = WidgetCollection(now, List(100) {
        ProgressSnapshot("00000000-0000-4000-8000-${it.toString().padStart(12, '0')}", "💗".repeat(120), "💗".repeat(40), 58.25, 111.0, "ring")
      }),
      philNotes = WidgetCollection(now, List(30) { PhilNoteSnapshot("note$it", "💗".repeat(1000)) }),
      studyPlan = StudyPlanSnapshot(now, "2026-12-21", 1000, 0, List(5) { StudyGoalSnapshot("💗".repeat(160), false) }),
      focusToday = FocusTodaySnapshot(now, "2026-12-21", 1290, 2),
    )
    assertEquals(full, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(full)))
    assertNull(WidgetStore.parseSnapshot(JSONObject(WidgetStore.serializeSnapshot(snapshot())).put("unknown", "x".repeat(262_144)).toString()))
  }

  @Test fun invalidProgressAndDuplicateIdsAreRejected() {
    for ((field, value) in listOf("target" to 0, "current" to -1, "current" to "58", "current" to 1e10,
      "id" to "not-a-uuid", "title" to " ", "unit" to "x".repeat(41), "style" to "dots")) {
      assertNull(WidgetStore.parseSnapshot(payload("progress", collection(JSONArray().put(progress().put(field, value))))))
    }
    assertNull(WidgetStore.parseSnapshot(payload("progress", collection(JSONArray().put(progress()).put(progress())))))
    val over = progress().put("current", 125)
    assertEquals(125.0, WidgetStore.parseSnapshot(payload("progress", collection(JSONArray().put(over))))!!.progress!!.items[0].current, 0.0)
  }

  @Test fun noteLimitsAndIdentityAreStrictButLineBreaksAndEmojiRemainReadable() {
    val valid = JSONObject().put("id", "a").put("text", "💗".repeat(1000))
    assertNotNull(WidgetStore.parseSnapshot(payload("philNotes", collection(JSONArray().put(valid)))))
    for (text in listOf("", "x".repeat(1001), "bad\u0000text", "\uD800")) {
      assertNull(WidgetStore.parseSnapshot(payload("philNotes", collection(JSONArray().put(JSONObject().put("id", "a").put("text", text))))))
    }
    assertNull(WidgetStore.parseSnapshot(payload("philNotes", collection(JSONArray().put(valid).put(valid)))))
    val many = JSONArray(); repeat(31) { many.put(JSONObject().put("id", "$it").put("text", "x")) }
    assertNull(WidgetStore.parseSnapshot(payload("philNotes", collection(many))))
  }

  @Test fun dailyCollectionsValidateDatesCountsAndTheirOwnSyncTimes() {
    for ((field, value) in listOf("dateKey" to "2026-02-30", "count" to -1, "count" to 1.5, "seconds" to "60", "syncedAt" to now + 1)) {
      assertNull(WidgetStore.parseSnapshot(payload("focusToday", focus().put(field, value))))
    }
    for ((field, value) in listOf("total" to 0, "completed" to 2, "items" to JSONArray(), "dateKey" to "not-today")) {
      assertNull(WidgetStore.parseSnapshot(payload("studyPlan", study().put(field, value))))
    }
    assertTrue(WidgetText.isCurrentCollectionDay(snapshot(), "2026-12-21", now, now, "Asia/Kolkata"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot(), "2026-12-20", now - 86_400_000, now, "Asia/Kolkata"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot(), "2026-12-21", now - 86_400_000, now, "Asia/Kolkata"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot(), "2026-12-21", now, now, "America/New_York"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot(), "2026-12-21", now, now + 86_400_000, "Asia/Kolkata"))
  }

  @Test fun focusMinutesAreNotRoundedUpAndRotationWorksWithoutNetwork() {
    assertEquals("0m", WidgetText.focusDuration(0))
    assertEquals("<1m", WidgetText.focusDuration(59))
    assertEquals("21m", WidgetText.focusDuration(1290))
    assertEquals("1h 20m", WidgetText.focusDuration(4800))
    assertEquals(-1, WidgetText.rotatingNoteIndex(0, 12, 0, now))
    assertEquals(0, WidgetText.rotatingNoteIndex(1, 12, 7, now))
    val first = WidgetText.rotatingNoteIndex(4, 12, 0, now)
    assertEquals((first + 1) % 4, WidgetText.rotatingNoteIndex(4, 12, 1, now))
    assertEquals((first + 1) % 4, WidgetText.rotatingNoteIndex(4, 12, 0, now + 4 * 3_600_000))
  }
}
