package com.moningi.oneballatatime.widget

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class TopFiveWidgetTest {
  private val syncedAt = 1_790_000_000_000L

  private fun snapshot(topFive: TopFiveSnapshot? = null) = WidgetSnapshot(
    generatedAt = syncedAt + 1000,
    timeZone = "Asia/Kolkata",
    today = TodaySnapshot("2026-09-19", 5.0, 25.0, 2, syncedAt + 86_400_000),
    countdowns = emptyList(), topFive = topFive,
  )

  private fun payload(topFive: JSONObject): String =
    JSONObject(WidgetStore.serializeSnapshot(snapshot())).put("topFive", topFive).toString()

  private fun topFiveJson() = JSONObject().put("syncedAt", syncedAt).put("tasks", JSONArray().put(
    JSONObject().put("title", "Try one example").put("started", true),
  ))

  @Test
  fun statusesDistinguishSignInOldWebsiteEmptyBoardAndActiveTasks() {
    assertEquals(TopFiveStatus.SIGN_IN, WidgetText.topFiveStatus(null))
    assertEquals(TopFiveStatus.NEEDS_SYNC, WidgetText.topFiveStatus(snapshot()))
    assertEquals(TopFiveStatus.EMPTY, WidgetText.topFiveStatus(snapshot(TopFiveSnapshot(syncedAt, emptyList()))))
    val active = snapshot(TopFiveSnapshot(syncedAt, listOf(TopFiveTaskSnapshot("Try", false))))
    assertEquals(TopFiveStatus.READY, WidgetText.topFiveStatus(active))
    // The active list is not a daily selection: it survives midnight, with its original sync time.
    assertEquals(TopFiveStatus.READY, WidgetText.topFiveStatus(active.copy(generatedAt = syncedAt + 2 * 86_400_000)))
  }

  @Test
  fun storageRoundTripsFiveTasksAndStripsNotesIdsAndOtherPrivateFields() {
    val tasks = JSONArray()
    repeat(5) { index ->
      tasks.put(JSONObject().put("title", "Task ${index + 1}").put("started", index == 0)
        .put("note", "PRIVATE-NOTE").put("id", "PRIVATE-ID").put("category", "PRIVATE-CATEGORY"))
    }
    val parsed = WidgetStore.parseSnapshot(payload(JSONObject().put("syncedAt", syncedAt).put("tasks", tasks)))!!
    assertEquals(5, parsed.topFive!!.tasks.size)
    assertEquals(TopFiveTaskSnapshot("Task 1", true), parsed.topFive.tasks[0])
    val saved = WidgetStore.serializeSnapshot(parsed)
    assertFalse(saved.contains("PRIVATE-"))
    assertEquals(parsed, WidgetStore.parseSnapshot(saved))
    val fields = JSONObject(saved).getJSONObject("topFive").getJSONArray("tasks").getJSONObject(0)
    assertEquals(setOf("title", "started"), fields.keys().asSequence().toSet())
  }

  @Test
  fun emptyBoardIsDifferentFromAnUnsupportedSnapshotAndPreservesItsOwnSyncTime() {
    val unknown = WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(snapshot()))!!
    assertNull(unknown.topFive)
    assertFalse(JSONObject(WidgetStore.serializeSnapshot(unknown)).has("topFive"))
    val empty = snapshot(TopFiveSnapshot(syncedAt - 86_400_000, emptyList()))
    val parsed = WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(empty))!!
    assertEquals(empty, parsed)
    assertEquals(syncedAt - 86_400_000, parsed.topFive!!.syncedAt)
  }

  @Test
  fun malformedTopFiveIsRejectedWithoutCoercingFieldsOrKeepingOverFiveTitles() {
    for ((field, value) in listOf(
      "syncedAt" to 0, "syncedAt" to -1, "syncedAt" to "123",
      "syncedAt" to (syncedAt + 1001), "syncedAt" to 1.5,
      "tasks" to JSONObject.NULL, "tasks" to "not an array",
      "tasks" to JSONArray().put(JSONObject.NULL),
    )) assertNull(WidgetStore.parseSnapshot(payload(topFiveJson().put(field, value))))
    val tooMany = JSONArray()
    repeat(6) { tooMany.put(JSONObject().put("title", "Task").put("started", false)) }
    assertNull(WidgetStore.parseSnapshot(payload(topFiveJson().put("tasks", tooMany))))
    for ((field, value) in listOf(
      "title" to 42, "title" to " ", "title" to "💗".repeat(241),
      "started" to "false", "started" to 1, "started" to JSONObject.NULL,
    )) {
      val json = topFiveJson()
      json.getJSONArray("tasks").getJSONObject(0).put(field, value)
      assertNull(WidgetStore.parseSnapshot(payload(json)))
    }
  }

  @Test
  fun rowTextPreservesLiteralTitlesAndUsesExplicitStartedAndEmptyMarkers() {
    assertEquals("1.  ▶ <b>Try one example</b>", WidgetText.topFiveRow(TopFiveTaskSnapshot("<b>Try one example</b>", true), 0))
    assertEquals("2.  A small task", WidgetText.topFiveRow(TopFiveTaskSnapshot("A small task", false), 1))
    assertEquals("5.  —", WidgetText.topFiveRow(null, 4))
    val unicode = topFiveJson()
    unicode.getJSONArray("tasks").getJSONObject(0).put("title", "💗".repeat(240))
    assertEquals("💗".repeat(240), WidgetStore.parseSnapshot(payload(unicode))!!.topFive!!.tasks[0].title)
    for (state in listOf(null, snapshot(), snapshot(TopFiveSnapshot(syncedAt, emptyList())))) {
      assertEquals(WidgetMode.TOP_FIVE, WidgetText.taskDisplayMode(WidgetMode.TOP_FIVE, state))
    }
  }
}
