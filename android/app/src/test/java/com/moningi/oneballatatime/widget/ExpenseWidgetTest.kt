package com.moningi.oneballatatime.widget

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.time.Instant

class ExpenseWidgetTest {
  private val now = Instant.parse("2026-12-21T06:00:00Z").toEpochMilli()
  private fun base() = WidgetSnapshot(now, "Asia/Kolkata",
    TodaySnapshot("2026-12-21", 0.0, 25.0, 0, Instant.parse("2026-12-21T18:30:00Z").toEpochMilli()), emptyList())
  private fun totals() = ExpenseTotalsSnapshot(now, "2026-12-21", ExpensePeriodSnapshot(30, 2),
    ExpensePeriodSnapshot(530, 3), ExpensePeriodSnapshot(1530, 4), ExpensePeriodSnapshot(11530, 5))

  @Test fun optionalExpenseTotalsRoundTripWithoutRawLedgerOrNotes() {
    assertNull(WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(base()))!!.expenses)
    val expected = base().copy(expenses = totals())
    val root = JSONObject(WidgetStore.serializeSnapshot(expected))
    root.getJSONObject("expenses").put("records", "PRIVATE").put("note", "PRIVATE")
    val parsed = WidgetStore.parseSnapshot(root.toString())!!
    assertEquals(expected, parsed)
    assertFalse(WidgetStore.serializeSnapshot(parsed).contains("PRIVATE"))
    val empty = ExpensePeriodSnapshot(0, 0)
    val zero = base().copy(expenses = ExpenseTotalsSnapshot(now, "2026-12-21", empty, empty, empty, empty))
    assertEquals(zero, WidgetStore.parseSnapshot(WidgetStore.serializeSnapshot(zero)))
  }

  @Test fun invalidOrContradictoryExpenseTotalsAreRejected() {
    fun root() = JSONObject(WidgetStore.serializeSnapshot(base().copy(expenses = totals())))
    for ((key, bad) in listOf("paise" to -1, "paise" to 0.5, "paise" to "30", "paise" to 0, "count" to 0, "count" to -1)) {
      val json = root(); json.getJSONObject("expenses").getJSONObject("day").put(key, bad)
      assertNull(WidgetStore.parseSnapshot(json.toString()))
    }
    for ((key, bad) in listOf("syncedAt" to now + 1, "dateKey" to "2026-02-30", "week" to JSONObject.NULL)) {
      val json = root(); json.getJSONObject("expenses").put(key, bad)
      assertNull(WidgetStore.parseSnapshot(json.toString()))
    }
    val json = root(); json.getJSONObject("expenses").getJSONObject("day").put("paise", 999999)
    assertNull(WidgetStore.parseSnapshot(json.toString()))
    assertNull(WidgetStore.parseSnapshot(root().put("expenses", JSONObject.NULL).toString()))
  }

  @Test fun amountsPreservePaiseAndEveryExpenseModeHasAnExplicitPeriod() {
    assertTrue(WidgetText.expenseMoney(30).contains("0.3"))
    assertTrue(WidgetText.expenseMoney(125050).contains("1,250.5"))
    assertTrue(WidgetText.expenseMoney(125050).contains("₹"))
    for ((mode, period) in listOf(WidgetMode.EXPENSE_DAY to "day", WidgetMode.EXPENSE_WEEK to "week",
      WidgetMode.EXPENSE_MONTH to "month", WidgetMode.EXPENSE_ALL to "all")) {
      assertEquals(period, WidgetText.expensePeriod(mode))
      assertEquals(mode, WidgetText.taskDisplayMode(mode, base(), now, "Asia/Kolkata"))
    }
    assertNull(WidgetText.expensePeriod(WidgetMode.TODAY))
    assertEquals(11530L, totals().period("all").paise)
  }

  @Test fun datedTotalsMustRefreshAcrossMidnightAndTimezoneChanges() {
    val snapshot = base().copy(expenses = totals())
    assertTrue(WidgetText.isCurrentCollectionDay(snapshot, totals().dateKey, totals().syncedAt, now, "Asia/Kolkata"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot, totals().dateKey, totals().syncedAt, now + 86_400_000, "Asia/Kolkata"))
    assertFalse(WidgetText.isCurrentCollectionDay(snapshot, totals().dateKey, totals().syncedAt, now, "America/New_York"))
  }
}
