package com.moningi.oneballatatime.widget

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WidgetProvidersTest {
  @Test
  fun registryIncludesEveryPickerEntryAndPreservesTheOriginalProvider() {
    assertEquals(setOf(
      OneBallWidgetProvider::class.java,
      FocusTaskWidgetProvider::class.java,
      LifeTodayWidgetProvider::class.java,
      FrogWidgetProvider::class.java,
      CountdownWidgetProvider::class.java,
      TodayIntentionWidgetProvider::class.java,
      TopFiveWidgetProvider::class.java,
      ProgressWidgetProvider::class.java,
      PhilNotesWidgetProvider::class.java,
      StudyPlanWidgetProvider::class.java,
      FocusTodayWidgetProvider::class.java,
      ExpenseDayWidgetProvider::class.java,
      ExpenseWeekWidgetProvider::class.java,
      ExpenseMonthWidgetProvider::class.java,
      ExpenseAllWidgetProvider::class.java,
    ), WidgetProviders.providerClasses)
    for (provider in WidgetProviders.providerClasses) {
      assertTrue(WidgetProviders.isKnownProvider(provider.name))
      if (provider != OneBallWidgetProvider::class.java) {
        assertEquals(OneBallWidgetProvider::class.java, provider.superclass)
      }
    }
  }

  @Test
  fun fixedEntriesChooseTheirOwnModeEvenWhenSetupIsSkipped() {
    for ((provider, expectedMode) in listOf(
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
    )) {
      val fixed = WidgetProviders.fixedModeFor(provider.name)
      assertEquals(expectedMode, fixed)
      assertEquals(expectedMode, WidgetStore.parseMode(null, fixed))
      for (oldChoice in WidgetMode.entries) {
        assertEquals(expectedMode, WidgetStore.parseMode(oldChoice.name, fixed))
      }
    }
  }

  @Test
  fun legacyWidgetsKeepTheirSelectionsAndUnknownProvidersAreNotRecognized() {
    assertNull(WidgetProviders.fixedModeFor(OneBallWidgetProvider::class.java.name))
    for (mode in WidgetMode.entries) {
      assertEquals(mode, WidgetStore.parseMode(mode.name,
        WidgetProviders.fixedModeFor(OneBallWidgetProvider::class.java.name)))
    }
    for (name in listOf(null, "", "another.app.WidgetProvider")) {
      assertFalse(WidgetProviders.isKnownProvider(name))
      assertNull(WidgetProviders.fixedModeFor(name))
    }
  }
}
