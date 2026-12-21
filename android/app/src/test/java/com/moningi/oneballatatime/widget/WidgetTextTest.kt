package com.moningi.oneballatatime.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import java.time.Instant
import java.util.Locale

class WidgetTextTest {
  @Test
  fun intentionStatus_coversSavedEmptyUnsupportedAndSignedOut() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = frogSnapshot().copy(dailyIntention = DailyIntentionSnapshot("2026-09-19", "Try one example"))
    assertEquals(IntentionStatus.READY, WidgetText.intentionStatus(snapshot, now, "Asia/Kolkata"))
    assertEquals(IntentionStatus.READY, WidgetText.intentionStatus(snapshot, now, "Asia/Calcutta"))
    assertEquals(IntentionStatus.NOT_SET, WidgetText.intentionStatus(snapshot.copy(
      dailyIntention = DailyIntentionSnapshot("2026-09-19", "")), now, "Asia/Kolkata"))
    assertEquals(IntentionStatus.NEEDS_SYNC, WidgetText.intentionStatus(frogSnapshot(), now, "Asia/Kolkata"))
    assertEquals(IntentionStatus.SIGN_IN, WidgetText.intentionStatus(null, now, "Asia/Kolkata"))
  }

  @Test
  fun intentionStatus_doesNotPresentOldPlansAsTodaysIntention() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = frogSnapshot().copy(dailyIntention = DailyIntentionSnapshot("2026-09-19", "Try one example"))
    for (stale in listOf(
      snapshot.copy(today = null), snapshot.copy(timeZone = "not-a-zone"),
      snapshot.copy(generatedAt = now - 86_400_000L),
      snapshot.copy(dailyIntention = DailyIntentionSnapshot("2026-09-18", "Old plan")),
      snapshot.copy(today = snapshot.today!!.copy(dayEndsAt = now)),
    )) assertEquals(IntentionStatus.NEEDS_SYNC, WidgetText.intentionStatus(stale, now, "Asia/Kolkata"))
    assertEquals(IntentionStatus.NEEDS_SYNC, WidgetText.intentionStatus(snapshot,
      Instant.parse("2026-09-19T18:30:00Z").toEpochMilli(), "Asia/Kolkata"))
    assertEquals(IntentionStatus.NEEDS_SYNC, WidgetText.intentionStatus(snapshot, now, "America/New_York"))
  }

  @Test
  fun countdownHeadline_usesOneDotPerCalendarDayStyleRounding() {
    val day = 86_400_000L
    assertEquals("69 days left", WidgetText.countdownHeadline(68 * day + 1, 0))
    assertEquals("69 days left", WidgetText.countdownHeadline(69 * day, 0))
    assertEquals("1 day left", WidgetText.countdownHeadline(day, 0))
  }

  @Test
  fun countdownHeadline_switchesToHoursAndMinutesInsideOneDay() {
    assertEquals("8h 10m left", WidgetText.countdownHeadline(29_400_000L, 0))
    assertEquals("1m left", WidgetText.countdownHeadline(1, 0))
    assertEquals("Time’s up", WidgetText.countdownHeadline(0, 0))
  }

  @Test
  fun points_keepsQuarterPointValuesWithoutNoise() {
    assertEquals("0.25", WidgetText.points(0.25))
    assertEquals("6.5", WidgetText.points(6.5))
    assertEquals("25", WidgetText.points(25.0))
  }

  @Test
  fun progressValuesAreClamped() {
    assertEquals(25, WidgetText.progress(6.25, 25.0))
    assertEquals(100, WidgetText.progress(40.0, 25.0))
    assertEquals(0, WidgetText.progress(-2.0, 25.0))
    assertEquals(50, WidgetText.timeProgress(100, 200, 150))
  }

  @Test
  fun currentDay_keepsCurrentSnapshotAndClearsYesterday() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val current = TodaySnapshot("2026-09-19", 6.5, 25.0, 4, now + 1_000)
    assertSame(current, WidgetText.forCurrentDay(current, "Asia/Kolkata", now, "Asia/Kolkata"))

    val stale = current.copy(dateKey = "2026-09-18")
    val rolled = WidgetText.forCurrentDay(stale, "Asia/Kolkata", now, "Asia/Kolkata")
    assertEquals("2026-09-19", rolled.dateKey)
    assertEquals(0.0, rolled.points, 0.0)
    assertEquals(0, rolled.completedCount)
    assertEquals(25.0, rolled.target, 0.0)
    assertEquals(Instant.parse("2026-09-19T18:30:00Z").toEpochMilli(), rolled.dayEndsAt)
  }

  @Test
  fun currentDay_clearsAggregateWhenDeviceTimezoneChanges() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val indiaSnapshot = TodaySnapshot("2026-09-19", 12.0, 25.0, 5, now + 1_000)
    val rolled = WidgetText.forCurrentDay(indiaSnapshot, "Asia/Kolkata", now, "America/New_York")

    assertEquals(0.0, rolled.points, 0.0)
    assertEquals(0, rolled.completedCount)
    assertEquals(25.0, rolled.target, 0.0)
  }

  @Test
  fun frogStatus_coversReadyCompletedEmptyLegacyAndSignedOut() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = frogSnapshot()
    assertEquals(FrogStatus.READY, WidgetText.frogStatus(snapshot, now, "Asia/Kolkata"))
    assertEquals(FrogStatus.COMPLETED, WidgetText.frogStatus(snapshot.copy(frog = snapshot.frog!!.copy(completed = true)), now, "Asia/Kolkata"))
    assertEquals(FrogStatus.NOT_SET, WidgetText.frogStatus(snapshot.copy(frog = null), now, "Asia/Kolkata"))
    assertEquals(FrogStatus.NEEDS_SYNC, WidgetText.frogStatus(snapshot.copy(frog = null, frogSupported = false), now, "Asia/Kolkata"))
    assertEquals(FrogStatus.SIGN_IN, WidgetText.frogStatus(null, now, "Asia/Kolkata"))
  }

  @Test
  fun frogStatus_neverShowsYesterdayOrAnotherTimezoneAsTodaysTask() {
    val snapshot = frogSnapshot()
    val midnight = Instant.parse("2026-09-19T18:30:00Z").toEpochMilli()
    assertEquals(FrogStatus.READY, WidgetText.frogStatus(snapshot, midnight - 1, "Asia/Kolkata"))
    assertEquals(FrogStatus.NEW_DAY, WidgetText.frogStatus(snapshot, midnight, "Asia/Kolkata"))
    val daytime = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    assertEquals(FrogStatus.NEW_DAY, WidgetText.frogStatus(snapshot, daytime, "America/New_York"))
    assertEquals(FrogStatus.NEEDS_SYNC, WidgetText.frogStatus(snapshot.copy(frog = snapshot.frog!!.copy(dateKey = "2026-09-18")), daytime, "Asia/Kolkata"))
    assertEquals(FrogStatus.NEW_DAY, WidgetText.frogStatus(snapshot.copy(timeZone = "not-a-zone"), daytime, "Asia/Kolkata"))
  }

  @Test
  fun frogStatus_respectsDayEndEvenWithMatchingDateAndEquivalentZoneNames() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = frogSnapshot()
    assertEquals(FrogStatus.READY, WidgetText.frogStatus(snapshot, now, "Asia/Calcutta"))
    assertEquals(FrogStatus.NEW_DAY, WidgetText.frogStatus(snapshot.copy(today = snapshot.today!!.copy(dayEndsAt = now)), now, "Asia/Kolkata"))
  }

  @Test
  fun taskDate_explicitlyDatesTheTaskUntilTheNextLauncherRefresh() {
    assertEquals("19 Sep", WidgetText.taskDate("2026-09-19", Locale.US))
    assertEquals("1 Jan", WidgetText.taskDate("2027-01-01", Locale.US))
  }

  @Test
  fun workingOnStatus_coversRunningPausedEmptyUnknownAndSignedOut() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = workingOnSnapshot()
    assertEquals(WorkingOnStatus.WORKING, WidgetText.workingOnStatus(snapshot, now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.PAUSED, WidgetText.workingOnStatus(snapshot.copy(workingOn = snapshot.workingOn!!.copy(paused = true)), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NOT_STARTED, WidgetText.workingOnStatus(snapshot.copy(workingOn = null), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot.copy(workingOnSupported = false), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.SIGN_IN, WidgetText.workingOnStatus(null, now, "Asia/Kolkata"))
  }

  @Test
  fun workingOnStatus_requiresCurrentSnapshotButAllowsSessionStartedYesterday() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val yesterday = Instant.parse("2026-09-18T06:00:00Z").toEpochMilli()
    val snapshot = workingOnSnapshot()
    assertEquals(WorkingOnStatus.WORKING, WidgetText.workingOnStatus(snapshot.copy(workingOn = snapshot.workingOn!!.copy(startedAt = yesterday)), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot.copy(generatedAt = yesterday), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot.copy(today = snapshot.today!!.copy(dateKey = "2026-09-18")), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot.copy(today = null), now, "Asia/Kolkata"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot, Instant.parse("2026-09-19T18:30:00Z").toEpochMilli(), "Asia/Kolkata"))
  }

  @Test
  fun workingOnStatus_requiresRefreshAfterTimezoneChange() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val snapshot = workingOnSnapshot()
    assertEquals(WorkingOnStatus.WORKING, WidgetText.workingOnStatus(snapshot, now, "Asia/Calcutta"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot, now, "America/New_York"))
    assertEquals(WorkingOnStatus.NEEDS_SYNC, WidgetText.workingOnStatus(snapshot.copy(timeZone = "not-a-zone"), now, "Asia/Kolkata"))
  }

  private fun workingOnSnapshot(): WidgetSnapshot = frogSnapshot().copy(
    workingOn = WorkingOnSnapshot("Understand one example", Instant.parse("2026-09-19T05:50:00Z").toEpochMilli(), false),
    workingOnSupported = true,
  )

  @Test
  fun taskDisplayMode_keepsRunningAndPausedFocusAheadOfFrog() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val running = workingOnSnapshot()
    val paused = running.copy(workingOn = running.workingOn!!.copy(paused = true))
    for (snapshot in listOf(running, paused)) {
      assertEquals(WidgetMode.WORKING_ON, WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, snapshot, now, "Asia/Kolkata"))
    }
  }

  @Test
  fun taskDisplayMode_fallsBackToFrogWhenFocusIsConfirmedEmpty() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val emptyFocus = workingOnSnapshot().copy(workingOn = null)
    val cases = listOf(
      emptyFocus to FrogStatus.READY,
      emptyFocus.copy(frog = emptyFocus.frog!!.copy(completed = true)) to FrogStatus.COMPLETED,
      emptyFocus.copy(frog = null) to FrogStatus.NOT_SET,
      emptyFocus.copy(frog = emptyFocus.frog.copy(dateKey = "2026-09-18")) to FrogStatus.NEEDS_SYNC,
      emptyFocus.copy(frog = null, frogSupported = false) to FrogStatus.NEEDS_SYNC,
    )
    for ((snapshot, expectedFrogStatus) in cases) {
      assertEquals(WidgetMode.FROG, WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, snapshot, now, "Asia/Kolkata"))
      assertEquals(expectedFrogStatus, WidgetText.frogStatus(snapshot, now, "Asia/Kolkata"))
    }
  }

  @Test
  fun taskDisplayMode_switchesBackToFocusWhenAnotherSessionStarts() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val running = workingOnSnapshot()
    val ended = running.copy(workingOn = null)
    val next = running.copy(workingOn = running.workingOn!!.copy(title = "Test the next example"))
    val actual = listOf(running, ended, next, ended).map {
      WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, it, now, "Asia/Kolkata")
    }
    assertEquals(listOf(WidgetMode.WORKING_ON, WidgetMode.FROG, WidgetMode.WORKING_ON, WidgetMode.FROG), actual)
  }

  @Test
  fun taskDisplayMode_doesNotMistakeUnknownOrStaleFocusForAnEmptySession() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    val emptyFocus = workingOnSnapshot().copy(workingOn = null)
    val unavailable = listOf(
      null,
      emptyFocus.copy(workingOnSupported = false),
      emptyFocus.copy(today = null),
      emptyFocus.copy(generatedAt = now - 86_400_000),
      emptyFocus.copy(today = emptyFocus.today!!.copy(dayEndsAt = now)),
      emptyFocus.copy(timeZone = "not-a-zone"),
    )
    for (snapshot in unavailable) {
      assertEquals(WidgetMode.WORKING_ON, WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, snapshot, now, "Asia/Kolkata"))
    }
    assertEquals(WidgetMode.WORKING_ON, WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, emptyFocus,
      Instant.parse("2026-09-19T18:30:00Z").toEpochMilli(), "Asia/Kolkata"))
    assertEquals(WidgetMode.WORKING_ON, WidgetText.taskDisplayMode(WidgetMode.WORKING_ON, emptyFocus, now, "America/New_York"))
  }

  @Test
  fun taskDisplayMode_preservesExplicitScoreCountdownAndFrogOnlyModes() {
    val now = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli()
    for (mode in listOf(WidgetMode.TODAY, WidgetMode.COUNTDOWN, WidgetMode.FROG, WidgetMode.TODAY_INTENTION)) {
      for (snapshot in listOf(null, workingOnSnapshot(), workingOnSnapshot().copy(workingOn = null))) {
        assertEquals(mode, WidgetText.taskDisplayMode(mode, snapshot, now, "Asia/Kolkata"))
      }
    }
  }

  private fun frogSnapshot(): WidgetSnapshot = WidgetSnapshot(
    generatedAt = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli(),
    timeZone = "Asia/Kolkata",
    today = TodaySnapshot("2026-09-19", 6.5, 25.0, 4, Instant.parse("2026-09-19T18:30:00Z").toEpochMilli()),
    countdowns = emptyList(),
    frog = FrogSnapshot("2026-09-19", "Try one problem", false),
    frogSupported = true,
  )
}
