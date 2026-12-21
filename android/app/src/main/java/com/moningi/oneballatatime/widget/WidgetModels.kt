package com.moningi.oneballatatime.widget

/**
 * A deliberately small projection of the web app's state, stored privately on-device.
 *
 * The widget never receives or persists the user's PIN, session cookie, task log, or countdown
 * notes. Only aggregate values and display fields for the frog/current task live here.
 */
data class WidgetSnapshot(
  val generatedAt: Long,
  val timeZone: String,
  val today: TodaySnapshot?,
  val countdowns: List<CountdownSnapshot>,
  val frog: FrogSnapshot? = null,
  val frogSupported: Boolean = false,
  val workingOn: WorkingOnSnapshot? = null,
  val workingOnSupported: Boolean = false,
)

data class FrogSnapshot(val dateKey: String, val title: String, val completed: Boolean)
data class WorkingOnSnapshot(val title: String, val startedAt: Long, val paused: Boolean)

internal enum class FrogStatus { SIGN_IN, NEEDS_SYNC, NEW_DAY, NOT_SET, READY, COMPLETED }
internal enum class WorkingOnStatus { SIGN_IN, NEEDS_SYNC, NOT_STARTED, WORKING, PAUSED }

data class TodaySnapshot(
  val dateKey: String,
  val points: Double,
  val target: Double,
  val completedCount: Int,
  val dayEndsAt: Long,
)

data class CountdownSnapshot(
  val id: String,
  val title: String,
  val emoji: String,
  val color: String,
  val style: String,
  val startAt: Long,
  val targetAt: Long,
)

enum class WidgetMode {
  TODAY,
  COUNTDOWN,
  FROG,
  WORKING_ON,
}

enum class WidgetTheme {
  NOTEBOOK,
  PLAID,
  CLEAN,
}

data class WidgetConfiguration(
  val mode: WidgetMode = WidgetMode.TODAY,
  val countdownId: String? = null,
  val theme: WidgetTheme = WidgetTheme.NOTEBOOK,
  val hideCountdownTitle: Boolean = false,
)
