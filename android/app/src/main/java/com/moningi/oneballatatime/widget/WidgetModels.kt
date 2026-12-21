package com.moningi.oneballatatime.widget

/**
 * A deliberately small projection of the web app's state, stored privately on-device.
 *
 * The widget never receives or persists the user's PIN, session cookie, task log, or countdown
 * notes or journal history. It contains aggregate values, selected task/goal display fields,
 * today's saved 1% intention, tracker counts, expense totals/counts, and Notes to Self text.
 * Individual expense records and their notes never cross this boundary.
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
  val dailyIntention: DailyIntentionSnapshot? = null,
  val topFive: TopFiveSnapshot? = null,
  val progress: WidgetCollection<ProgressSnapshot>? = null,
  val philNotes: WidgetCollection<PhilNoteSnapshot>? = null,
  val studyPlan: StudyPlanSnapshot? = null,
  val focusToday: FocusTodaySnapshot? = null,
  val expenses: ExpenseTotalsSnapshot? = null,
)

data class FrogSnapshot(val dateKey: String, val title: String, val completed: Boolean)
data class WorkingOnSnapshot(val title: String, val startedAt: Long, val paused: Boolean)
data class DailyIntentionSnapshot(val dateKey: String, val text: String)
data class TopFiveTaskSnapshot(val title: String, val started: Boolean)
data class TopFiveSnapshot(val syncedAt: Long, val tasks: List<TopFiveTaskSnapshot>)
data class WidgetCollection<T>(val syncedAt: Long, val items: List<T>)
data class ProgressSnapshot(val id: String, val title: String, val unit: String, val current: Double, val target: Double, val style: String)
data class PhilNoteSnapshot(val id: String, val text: String)
data class StudyGoalSnapshot(val title: String, val completed: Boolean)
data class StudyPlanSnapshot(val syncedAt: Long, val dateKey: String, val total: Int, val completed: Int, val items: List<StudyGoalSnapshot>)
data class FocusTodaySnapshot(val syncedAt: Long, val dateKey: String, val seconds: Long, val count: Int)
data class ExpensePeriodSnapshot(val paise: Long, val count: Int)
data class ExpenseTotalsSnapshot(val syncedAt: Long, val dateKey: String, val day: ExpensePeriodSnapshot,
  val week: ExpensePeriodSnapshot, val month: ExpensePeriodSnapshot, val all: ExpensePeriodSnapshot) {
  fun period(key: String): ExpensePeriodSnapshot = when (key) { "day" -> day; "week" -> week; "month" -> month; else -> all }
}

internal enum class FrogStatus { SIGN_IN, NEEDS_SYNC, NEW_DAY, NOT_SET, READY, COMPLETED }
internal enum class WorkingOnStatus { SIGN_IN, NEEDS_SYNC, NOT_STARTED, WORKING, PAUSED }
internal enum class IntentionStatus { SIGN_IN, NEEDS_SYNC, NOT_SET, READY }
internal enum class TopFiveStatus { SIGN_IN, NEEDS_SYNC, EMPTY, READY }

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
  TODAY_INTENTION,
  TOP_FIVE,
  PROGRESS,
  PHIL_NOTES,
  STUDY_PLAN,
  FOCUS_TODAY,
  EXPENSE_DAY,
  EXPENSE_WEEK,
  EXPENSE_MONTH,
  EXPENSE_ALL,
}

enum class WidgetTheme {
  NOTEBOOK,
  PLAID,
  CLEAN,
}

data class WidgetConfiguration(
  val mode: WidgetMode = WidgetMode.WORKING_ON,
  val countdownId: String? = null,
  val theme: WidgetTheme = WidgetTheme.NOTEBOOK,
  val hideCountdownTitle: Boolean = false,
  val progressId: String? = null,
  val progressStyle: String = "ring",
)
