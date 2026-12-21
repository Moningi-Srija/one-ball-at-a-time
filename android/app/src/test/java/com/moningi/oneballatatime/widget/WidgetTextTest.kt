package com.moningi.oneballatatime.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test
import java.time.Instant
import java.util.Locale

class WidgetTextTest {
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

  private fun frogSnapshot(): WidgetSnapshot = WidgetSnapshot(
    generatedAt = Instant.parse("2026-09-19T06:00:00Z").toEpochMilli(),
    timeZone = "Asia/Kolkata",
    today = TodaySnapshot("2026-09-19", 6.5, 25.0, 4, Instant.parse("2026-09-19T18:30:00Z").toEpochMilli()),
    countdowns = emptyList(),
    frog = FrogSnapshot("2026-09-19", "Try one problem", false),
    frogSupported = true,
  )
}
