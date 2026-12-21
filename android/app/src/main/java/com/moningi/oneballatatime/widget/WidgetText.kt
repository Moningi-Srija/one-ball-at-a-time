package com.moningi.oneballatatime.widget

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.ceil

internal object WidgetText {
  private const val MINUTE = 60_000L
  private const val HOUR = 60 * MINUTE
  private const val DAY = 24 * HOUR

  fun points(value: Double): String =
    BigDecimal.valueOf(value)
      .setScale(2, RoundingMode.HALF_UP)
      .stripTrailingZeros()
      .toPlainString()

  fun countdownHeadline(targetAt: Long, now: Long): String {
    val remaining = targetAt - now
    if (remaining <= 0L) return "Time’s up"
    if (remaining >= DAY) {
      val days = ceil(remaining.toDouble() / DAY).toLong()
      return if (days == 1L) "1 day left" else "$days days left"
    }
    if (remaining >= HOUR) {
      val hours = remaining / HOUR
      val minutes = (remaining % HOUR) / MINUTE
      return if (minutes == 0L) "${hours}h left" else "${hours}h ${minutes}m left"
    }
    val minutes = maxOf(1L, ceil(remaining.toDouble() / MINUTE).toLong())
    return "${minutes}m left"
  }

  fun targetDate(epochMillis: Long, timeZone: String): String {
    val zone = runCatching { ZoneId.of(timeZone) }.getOrDefault(ZoneId.systemDefault())
    return TARGET_FORMATTER.withLocale(Locale.getDefault()).withZone(zone).format(Instant.ofEpochMilli(epochMillis))
  }

  fun progress(value: Double, target: Double): Int =
    if (target <= 0.0) 0 else ((value / target) * 100.0).toInt().coerceIn(0, 100)

  fun timeProgress(startAt: Long, targetAt: Long, now: Long): Int {
    if (targetAt <= startAt) return if (now >= targetAt) 100 else 0
    return (((now - startAt).toDouble() / (targetAt - startAt)) * 100.0).toInt().coerceIn(0, 100)
  }

  private fun sameLocalDay(dateKey: String, snapshotTimeZone: String, now: Long, currentTimeZone: String): Boolean {
    val zone = runCatching { ZoneId.of(currentTimeZone) }.getOrDefault(ZoneId.systemDefault())
    val snapshotZone = runCatching { ZoneId.of(snapshotTimeZone) }.getOrDefault(zone)
    return snapshotZone.rules == zone.rules && Instant.ofEpochMilli(now).atZone(zone).toLocalDate().toString() == dateKey
  }

  private fun isCurrentDaySnapshot(snapshot: WidgetSnapshot, now: Long, currentTimeZone: String): Boolean {
    val today = snapshot.today ?: return false
    return runCatching { ZoneId.of(snapshot.timeZone) }.isSuccess &&
      sameLocalDay(today.dateKey, snapshot.timeZone, now, currentTimeZone) && now < today.dayEndsAt
  }

  /** A cached task must not masquerade as today's frog after midnight or a timezone change. */
  fun frogStatus(
    snapshot: WidgetSnapshot?,
    now: Long = System.currentTimeMillis(),
    currentTimeZone: String = ZoneId.systemDefault().id,
  ): FrogStatus {
    if (snapshot == null) return FrogStatus.SIGN_IN
    if (!snapshot.frogSupported) return FrogStatus.NEEDS_SYNC
    val today = snapshot.today ?: return FrogStatus.NEEDS_SYNC
    if (!isCurrentDaySnapshot(snapshot, now, currentTimeZone)) {
      return FrogStatus.NEW_DAY
    }
    val frog = snapshot.frog ?: return FrogStatus.NOT_SET
    if (frog.dateKey != today.dateKey) return FrogStatus.NEEDS_SYNC
    return if (frog.completed) FrogStatus.COMPLETED else FrogStatus.READY
  }

  /** The task can span days, but the snapshot must have been confirmed on the current local day. */
  fun workingOnStatus(
    snapshot: WidgetSnapshot?,
    now: Long = System.currentTimeMillis(),
    currentTimeZone: String = ZoneId.systemDefault().id,
  ): WorkingOnStatus {
    if (snapshot == null) return WorkingOnStatus.SIGN_IN
    if (!snapshot.workingOnSupported || !isCurrentDaySnapshot(snapshot, now, currentTimeZone)) {
      return WorkingOnStatus.NEEDS_SYNC
    }
    val today = snapshot.today ?: return WorkingOnStatus.NEEDS_SYNC
    if (!sameLocalDay(today.dateKey, snapshot.timeZone, snapshot.generatedAt, currentTimeZone)) {
      return WorkingOnStatus.NEEDS_SYNC
    }
    val workingOn = snapshot.workingOn ?: return WorkingOnStatus.NOT_STARTED
    return if (workingOn.paused) WorkingOnStatus.PAUSED else WorkingOnStatus.WORKING
  }

  fun lastSynced(epochMillis: Long, timeZone: String): String =
    "Synced ${targetDate(epochMillis, timeZone)}"

  fun isCurrentCollectionDay(snapshot: WidgetSnapshot, dateKey: String, syncedAt: Long,
    now: Long = System.currentTimeMillis(), currentTimeZone: String = ZoneId.systemDefault().id): Boolean =
    isCurrentDaySnapshot(snapshot, now, currentTimeZone) &&
      sameLocalDay(dateKey, snapshot.timeZone, now, currentTimeZone) &&
      sameLocalDay(dateKey, snapshot.timeZone, syncedAt, currentTimeZone)

  fun focusDuration(seconds: Long): String {
    if (seconds in 1..59) return "<1m"
    val minutes = seconds / 60
    return if (minutes < 60) "${minutes}m" else "${minutes / 60}h ${minutes % 60}m"
  }

  fun expensePeriod(mode: WidgetMode): String? = when (mode) {
    WidgetMode.EXPENSE_DAY -> "day"
    WidgetMode.EXPENSE_WEEK -> "week"
    WidgetMode.EXPENSE_MONTH -> "month"
    WidgetMode.EXPENSE_ALL -> "all"
    else -> null
  }

  fun expenseMoney(paise: Long): String = java.text.NumberFormat.getCurrencyInstance(Locale.forLanguageTag("en-IN")).apply {
    minimumFractionDigits = 0; maximumFractionDigits = 2
  }.format(BigDecimal.valueOf(paise, 2))

  fun rotatingNoteIndex(size: Int, widgetId: Int, offset: Int, now: Long = System.currentTimeMillis()): Int =
    if (size <= 0) -1 else Math.floorMod(now / (4 * HOUR) + widgetId.toLong() + offset, size.toLong()).toInt()

  // Active board tasks carry over until finished; do not erase them at midnight.
  fun topFiveStatus(snapshot: WidgetSnapshot?): TopFiveStatus = when {
    snapshot == null -> TopFiveStatus.SIGN_IN
    snapshot.topFive == null -> TopFiveStatus.NEEDS_SYNC
    snapshot.topFive.tasks.isEmpty() -> TopFiveStatus.EMPTY
    else -> TopFiveStatus.READY
  }

  fun topFiveRow(task: TopFiveTaskSnapshot?, index: Int): String =
    "${index + 1}.  " + (task?.let { (if (it.started) "▶ " else "") + it.title } ?: "—")

  fun intentionStatus(
    snapshot: WidgetSnapshot?,
    now: Long = System.currentTimeMillis(),
    currentTimeZone: String = ZoneId.systemDefault().id,
  ): IntentionStatus {
    if (snapshot == null) return IntentionStatus.SIGN_IN
    val intention = snapshot.dailyIntention ?: return IntentionStatus.NEEDS_SYNC
    if (!isCurrentDaySnapshot(snapshot, now, currentTimeZone) || intention.dateKey != snapshot.today?.dateKey ||
      !sameLocalDay(intention.dateKey, snapshot.timeZone, snapshot.generatedAt, currentTimeZone)) {
      return IntentionStatus.NEEDS_SYNC
    }
    return if (intention.text.isBlank()) IntentionStatus.NOT_SET else IntentionStatus.READY
  }

  /** Only a confirmed empty Focus session falls back; unknown/stale data must request a sync. */
  fun taskDisplayMode(
    configuredMode: WidgetMode,
    snapshot: WidgetSnapshot?,
    now: Long = System.currentTimeMillis(),
    currentTimeZone: String = ZoneId.systemDefault().id,
  ): WidgetMode =
    if (configuredMode == WidgetMode.WORKING_ON &&
      workingOnStatus(snapshot, now, currentTimeZone) == WorkingOnStatus.NOT_STARTED) {
      WidgetMode.FROG
    } else configuredMode

  fun taskDate(dateKey: String, locale: Locale = Locale.getDefault()): String =
    DateTimeFormatter.ofPattern("d MMM", locale).format(LocalDate.parse(dateKey))

  /** Never label yesterday's cached score as today's while the app is closed overnight. */
  fun forCurrentDay(
    today: TodaySnapshot,
    snapshotTimeZone: String,
    now: Long = System.currentTimeMillis(),
    currentTimeZone: String = ZoneId.systemDefault().id,
  ): TodaySnapshot {
    val zone = runCatching { ZoneId.of(currentTimeZone) }.getOrDefault(ZoneId.systemDefault())
    val instant = Instant.ofEpochMilli(now)
    val current = instant.atZone(zone)
    val dateKey = current.toLocalDate().toString()
    if (sameLocalDay(today.dateKey, snapshotTimeZone, now, currentTimeZone)) return today
    val nextDayStart = current.toLocalDate().plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
    return today.copy(
      dateKey = dateKey,
      points = 0.0,
      completedCount = 0,
      dayEndsAt = nextDayStart,
    )
  }

  private val TARGET_FORMATTER = DateTimeFormatter.ofPattern("EEE, d MMM · h:mm a")
}
