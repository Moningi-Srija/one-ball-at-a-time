package com.moningi.oneballatatime.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.junit.Test

class WidgetStoreTest {
  @Test
  fun dailyIntention_roundTripsOnlyTheDatedPlanNotJournalHistory() {
    val value = JSONObject().put("dateKey", "2026-09-19").put("text", "Try one small example.")
      .put("improved", "PRIVATE-REFLECTION").put("nextStep", "PRIVATE-TOMORROW")
      .put("entries", "PRIVATE-HISTORY")
    val parsed = WidgetStore.parseSnapshot(baseSnapshot().put("dailyIntention", value).toString())!!
    assertEquals(DailyIntentionSnapshot("2026-09-19", "Try one small example."), parsed.dailyIntention)
    val saved = WidgetStore.serializeSnapshot(parsed)
    assertFalse(saved.contains("PRIVATE-"))
    assertEquals(setOf("dateKey", "text"), JSONObject(saved).getJSONObject("dailyIntention").keys().asSequence().toSet())
    assertEquals(parsed, WidgetStore.parseSnapshot(saved))
  }

  @Test
  fun dailyIntention_distinguishesUnknownFromConfirmedEmptyAndPreservesUnicode() {
    val legacy = WidgetStore.parseSnapshot(baseSnapshot().toString())!!
    assertNull(legacy.dailyIntention)
    assertFalse(JSONObject(WidgetStore.serializeSnapshot(legacy)).has("dailyIntention"))
    for (text in listOf("", "💗".repeat(140), "<b>A literal plan</b>")) {
      val value = JSONObject().put("dateKey", "2026-09-19").put("text", text)
      val parsed = WidgetStore.parseSnapshot(baseSnapshot().put("dailyIntention", value).toString())!!
      assertEquals(text, parsed.dailyIntention!!.text)
      assertEquals(parsed, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(parsed)))
    }
  }

  @Test
  fun dailyIntention_rejectsInvalidDatesTypesAndMultilineOrOversizedText() {
    val valid = JSONObject().put("dateKey", "2026-09-19").put("text", "Start small")
    for ((field, badValue) in listOf(
      "dateKey" to "2026-02-30", "dateKey" to 42, "text" to 42, "text" to JSONObject.NULL,
      "text" to "💗".repeat(141), "text" to "first\nsecond", "text" to "bad\u0000text",
      "text" to "bad\u2028text", "text" to "\uD800",
    )) {
      val value = JSONObject(valid.toString()).put(field, badValue)
      assertNull(WidgetStore.parseSnapshot(baseSnapshot().put("dailyIntention", value).toString()))
    }
    assertNull(WidgetStore.parseSnapshot(baseSnapshot().put("dailyIntention", JSONObject.NULL).toString()))
  }

  @Test
  fun widgetMode_defaultsToFocusThenFrogWithoutChangingSavedChoices() {
    assertEquals(WidgetMode.WORKING_ON, WidgetConfiguration().mode)
    assertEquals(WidgetMode.WORKING_ON, WidgetStore.parseMode(null))
    assertEquals(WidgetMode.WORKING_ON, WidgetStore.parseMode("unknown"))
    for (mode in WidgetMode.entries) {
      assertEquals(mode, WidgetStore.parseMode(mode.name))
    }
  }

  @Test
  fun parseSnapshot_acceptsSanitizedPayloadAndZeroTarget() {
    val parsed =
      WidgetStore.parseSnapshot(
        """
        {
          "generatedAt": 1790000000000,
          "timeZone": "Asia/Kolkata",
          "today": {
            "dateKey": "2026-09-19",
            "points": 6.5,
            "target": 0,
            "completedCount": 4,
            "dayEndsAt": 1790006400000,
            "privateTaskNames": ["must never survive"]
          },
          "countdowns": [{
            "id": "interview",
            "title": "First Interview",
            "emoji": "😎",
            "color": "#c0376a",
            "style": "court-grid",
            "startAt": 1780000000000,
            "targetAt": 1800000000000,
            "note": "must never survive"
          }],
          "pin": "must never survive",
          "log": [{"title": "must never survive"}]
        }
        """.trimIndent(),
      )

    assertNotNull(parsed)
    assertEquals(0.0, parsed!!.today!!.target, 0.0)
    assertEquals(1, parsed.countdowns.size)
    assertEquals("First Interview", parsed.countdowns.single().title)
  }

  @Test
  fun parseSnapshot_rejectsMissingOrMalformedTodayState() {
    assertNull(WidgetStore.parseSnapshot("{}"))
    assertNull(WidgetStore.parseSnapshot("""{"today":{},"countdowns":[]}"""))
    assertNull(
      WidgetStore.parseSnapshot(
        """{"today":{"dateKey":"not-a-date","points":1,"target":25,"dayEndsAt":1},"countdowns":[]}""",
      ),
    )
  }

  @Test
  fun parseSnapshot_rejectsOversizedPayloadBeforeJsonParsing() {
    assertNull(WidgetStore.parseSnapshot("x".repeat(131_073)))
  }

  @Test
  fun frog_acceptsOnlyDisplayFieldsAndSerializesNoNotesOrCredentials() {
    val json = baseSnapshot().put("frog", JSONObject()
      .put("dateKey", "2026-09-19")
      .put("title", "  Work through one problem  ")
      .put("completed", true)
      .put("note", "PRIVATE-NOTE")
      .put("taskId", "PRIVATE-ID"))
      .put("pin", "PRIVATE-PIN")
    val parsed = WidgetStore.parseSnapshot(json.toString())!!
    assertTrue(parsed.frogSupported)
    assertEquals(FrogSnapshot("2026-09-19", "Work through one problem", true), parsed.frog)
    val saved = WidgetStore.serializeSnapshot(parsed)
    assertFalse(saved.contains("PRIVATE-"))
    assertEquals(parsed, WidgetStore.parseSnapshot(saved))
    assertEquals(setOf("dateKey", "title", "completed"), JSONObject(saved).getJSONObject("frog").keys().asSequence().toSet())
  }

  @Test
  fun frog_distinguishesLegacySnapshotsFromAnExplicitEmptySelection() {
    val legacy = WidgetStore.parseSnapshot(baseSnapshot().toString())!!
    assertFalse(legacy.frogSupported)
    assertNull(legacy.frog)
    assertFalse(JSONObject(WidgetStore.serializeSnapshot(legacy)).has("frog"))
    val empty = WidgetStore.parseSnapshot(baseSnapshot().put("frog", JSONObject.NULL).toString())!!
    assertTrue(empty.frogSupported)
    assertNull(empty.frog)
    assertTrue(JSONObject(WidgetStore.serializeSnapshot(empty)).isNull("frog"))
    assertEquals(empty, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(empty)))
  }

  @Test
  fun frog_rejectsMalformedFieldsWithoutCoercingTypes() {
    val valid = JSONObject().put("dateKey", "2026-09-19").put("title", "Start here").put("completed", false)
    for ((field, badValue) in listOf(
      "title" to " ", "title" to "a".repeat(241), "title" to 42,
      "dateKey" to "2026-02-30", "dateKey" to "yesterday",
      "completed" to "false", "completed" to JSONObject.NULL,
    )) {
      val malformed = JSONObject(valid.toString()).put(field, badValue)
      assertNull("Must reject $field", WidgetStore.parseSnapshot(baseSnapshot().put("frog", malformed).toString()))
    }
    assertNull(WidgetStore.parseSnapshot(baseSnapshot().put("frog", "not an object").toString()))
  }

  @Test
  fun frog_titleLimitCountsUnicodeCodePoints() {
    fun payload(title: String) = baseSnapshot().put("frog", JSONObject()
      .put("dateKey", "2026-09-19").put("title", title).put("completed", false)).toString()
    assertEquals("🐸".repeat(240), WidgetStore.parseSnapshot(payload("🐸".repeat(240)))!!.frog!!.title)
    assertNull(WidgetStore.parseSnapshot(payload("🐸".repeat(241))))
  }

  @Test
  fun clearMessage_isExplicitAndCannotBeMistakenForASnapshot() {
    assertTrue(WidgetStore.isClearMessage("""{"type":"clear"}"""))
    assertFalse(WidgetStore.isClearMessage("{}"))
    assertFalse(WidgetStore.isClearMessage("""{"type":"clear","frog":null}"""))
    assertFalse(WidgetStore.isClearMessage("""{"type":true}"""))
    assertFalse(WidgetStore.isClearMessage("x".repeat(129)))
    assertNull(WidgetStore.parseSnapshot("""{"type":"clear"}"""))
  }

  @Test
  fun workingOn_roundTripsOnlyDisplayFieldsAndKeepsFrogIndependent() {
    val json = baseSnapshot().put("workingOn", workingOn()
      .put("title", "  Understand one example  ")
      .put("note", "PRIVATE-NOTE").put("id", "PRIVATE-SESSION"))
      .put("frog", JSONObject.NULL)
      .put("activeFocusSession", JSONObject().put("note", "PRIVATE-NOTE"))
    val parsed = WidgetStore.parseSnapshot(json.toString())!!
    assertTrue(parsed.workingOnSupported)
    assertTrue(parsed.frogSupported)
    assertEquals(WorkingOnSnapshot("Understand one example", 1789999999000L, false), parsed.workingOn)
    assertNull(parsed.frog)
    val saved = WidgetStore.serializeSnapshot(parsed)
    assertFalse(saved.contains("PRIVATE-"))
    assertEquals(setOf("title", "startedAt", "paused"), JSONObject(saved).getJSONObject("workingOn").keys().asSequence().toSet())
    assertEquals(parsed, WidgetStore.parseSnapshot(saved))
    assertTrue(WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", workingOn().put("paused", true)).toString())!!.workingOn!!.paused)
  }

  @Test
  fun workingOn_distinguishesUnknownAndConfirmedEmpty() {
    val legacy = WidgetStore.parseSnapshot(baseSnapshot().toString())!!
    assertFalse(legacy.workingOnSupported)
    assertNull(legacy.workingOn)
    assertFalse(JSONObject(WidgetStore.serializeSnapshot(legacy)).has("workingOn"))
    val empty = WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", JSONObject.NULL).toString())!!
    assertTrue(empty.workingOnSupported)
    assertNull(empty.workingOn)
    assertTrue(JSONObject(WidgetStore.serializeSnapshot(empty)).isNull("workingOn"))
    assertEquals(empty, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(empty)))
  }

  @Test
  fun workingOn_rejectsMalformedFieldsAndNeverCoercesPauseOrStart() {
    for ((field, badValue) in listOf(
      "title" to " ", "title" to "a".repeat(241), "title" to 42,
      "startedAt" to 0, "startedAt" to -1, "startedAt" to 1.5,
      "startedAt" to 1790000000001L, "startedAt" to "1789999999000",
      "startedAt" to true, "startedAt" to JSONObject.NULL, "startedAt" to 1.0e100,
      "paused" to "false", "paused" to 0, "paused" to JSONObject.NULL,
    )) {
      val payload = baseSnapshot().put("workingOn", workingOn().put(field, badValue))
      assertNull("Must reject $field=$badValue", WidgetStore.parseSnapshot(payload.toString()))
    }
    assertNull(WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", "not an object").toString()))
  }

  @Test
  fun workingOn_titleLimitCountsCodePointsAndUsesLiteralText() {
    val title = "🐸".repeat(240)
    assertEquals(title, WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", workingOn().put("title", title)).toString())!!.workingOn!!.title)
    assertNull(WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", workingOn().put("title", title + "🐸")).toString()))
    val literal = "<b>Try one example</b>"
    assertEquals(literal, WidgetStore.parseSnapshot(baseSnapshot().put("workingOn", workingOn().put("title", literal)).toString())!!.workingOn!!.title)
  }

  private fun workingOn() = JSONObject().put("title", "One example").put("startedAt", 1789999999000L).put("paused", false)

  private fun baseSnapshot() = JSONObject("""{
    "generatedAt":1790000000000,"timeZone":"Asia/Kolkata",
    "today":{"dateKey":"2026-09-19","points":6.5,"target":25,"completedCount":2,"dayEndsAt":1790006400000},
    "countdowns":[]
  }""")
}
