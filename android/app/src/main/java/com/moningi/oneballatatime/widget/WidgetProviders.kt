package com.moningi.oneballatatime.widget

/** Separate launcher entries reuse the same storage, renderer and update lifecycle. */
class FocusTaskWidgetProvider : OneBallWidgetProvider()
class LifeTodayWidgetProvider : OneBallWidgetProvider()
class FrogWidgetProvider : OneBallWidgetProvider()
class CountdownWidgetProvider : OneBallWidgetProvider()
class TodayIntentionWidgetProvider : OneBallWidgetProvider()
class TopFiveWidgetProvider : OneBallWidgetProvider()
class ProgressWidgetProvider : OneBallWidgetProvider()
class PhilNotesWidgetProvider : OneBallWidgetProvider()
class StudyPlanWidgetProvider : OneBallWidgetProvider()
class FocusTodayWidgetProvider : OneBallWidgetProvider()
class ExpenseDayWidgetProvider : OneBallWidgetProvider()
class ExpenseWeekWidgetProvider : OneBallWidgetProvider()
class ExpenseMonthWidgetProvider : OneBallWidgetProvider()
class ExpenseAllWidgetProvider : OneBallWidgetProvider()

internal object WidgetProviders {
  private val modes: Map<Class<out OneBallWidgetProvider>, WidgetMode?> = linkedMapOf(
    OneBallWidgetProvider::class.java to null, // preserve existing configurable widgets
    FocusTaskWidgetProvider::class.java to WidgetMode.WORKING_ON,
    LifeTodayWidgetProvider::class.java to WidgetMode.TODAY,
    FrogWidgetProvider::class.java to WidgetMode.FROG,
    CountdownWidgetProvider::class.java to WidgetMode.COUNTDOWN,
    TodayIntentionWidgetProvider::class.java to WidgetMode.TODAY_INTENTION,
    TopFiveWidgetProvider::class.java to WidgetMode.TOP_FIVE,
    ProgressWidgetProvider::class.java to WidgetMode.PROGRESS,
    PhilNotesWidgetProvider::class.java to WidgetMode.PHIL_NOTES,
    StudyPlanWidgetProvider::class.java to WidgetMode.STUDY_PLAN,
    FocusTodayWidgetProvider::class.java to WidgetMode.FOCUS_TODAY,
    ExpenseDayWidgetProvider::class.java to WidgetMode.EXPENSE_DAY,
    ExpenseWeekWidgetProvider::class.java to WidgetMode.EXPENSE_WEEK,
    ExpenseMonthWidgetProvider::class.java to WidgetMode.EXPENSE_MONTH,
    ExpenseAllWidgetProvider::class.java to WidgetMode.EXPENSE_ALL,
  )

  val providerClasses: Set<Class<out OneBallWidgetProvider>> get() = modes.keys

  fun fixedModeFor(providerClassName: String?): WidgetMode? =
    modes.entries.firstOrNull { it.key.name == providerClassName }?.value

  fun isKnownProvider(providerClassName: String?): Boolean =
    modes.keys.any { it.name == providerClassName }
}
