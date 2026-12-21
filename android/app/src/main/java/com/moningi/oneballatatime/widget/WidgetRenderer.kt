package com.moningi.oneballatatime.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.Intent
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.os.Build
import android.os.SystemClock
import android.view.View
import android.widget.RemoteViews
import androidx.core.graphics.toColorInt
import androidx.core.graphics.createBitmap
import com.moningi.oneballatatime.MainActivity
import com.moningi.oneballatatime.R

internal object WidgetRenderer {
  private const val WIDE_BREAKPOINT_DP = 250
  private const val DAY = 86_400_000L

  fun render(context: Context, appWidgetManager: AppWidgetManager, appWidgetId: Int): RemoteViews {
    val options = appWidgetManager.getAppWidgetOptions(appWidgetId)
    val isWide = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH) >= WIDE_BREAKPOINT_DP
    val fixedMode = WidgetProviders.fixedModeFor(appWidgetManager.getAppWidgetInfo(appWidgetId)?.provider?.className)
    val configuration = WidgetStore.readConfiguration(context, appWidgetId, fixedMode)
    val snapshot = WidgetStore.readSnapshot(context)
    val displayMode = WidgetText.taskDisplayMode(configuration.mode, snapshot)
    val expensePeriod = WidgetText.expensePeriod(displayMode)
    val textCardMode = displayMode == WidgetMode.FROG || displayMode == WidgetMode.WORKING_ON ||
      displayMode == WidgetMode.TODAY_INTENTION
    val views =
      RemoteViews(
        context.packageName,
        when {
          displayMode == WidgetMode.TOP_FIVE || displayMode == WidgetMode.STUDY_PLAN -> R.layout.widget_top_five
          displayMode == WidgetMode.PROGRESS -> R.layout.widget_progress_tracker
          displayMode == WidgetMode.PHIL_NOTES -> R.layout.widget_phil_note
          displayMode == WidgetMode.FOCUS_TODAY || expensePeriod != null -> R.layout.widget_one_ball_task
          textCardMode -> R.layout.widget_one_ball_task
          isWide -> R.layout.widget_one_ball_wide
          else -> R.layout.widget_one_ball_compact
        },
      )
    applyTheme(views, configuration.theme)

    if (expensePeriod != null) {
      val totals = snapshot?.expenses
      val current = totals != null && (expensePeriod == "all" || WidgetText.isCurrentCollectionDay(snapshot, totals.dateKey, totals.syncedAt))
      val total = if (current) totals!!.period(expensePeriod) else null
      val label = when (expensePeriod) { "day" -> "TODAY"; "week" -> "THIS WEEK"; "month" -> "THIS MONTH"; else -> "ALL TIME" }
      renderTaskContent(views, snapshot, "SPENDING · $label",
        total?.let { WidgetText.expenseMoney(it.paise) } ?: if (snapshot == null) "Sign in to see spending" else "Open the app to sync",
        total?.let { "${it.count} ${if (it.count == 1) "expense" else "expenses"} · tap for details" } ?: "Your saved expenses, all categories")
      totals?.let { views.setTextViewText(R.id.widget_footer, WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id)) }
      setOpenIntent(context, views, appWidgetId, "expenses-$expensePeriod", null)
      return views
    }

    when (displayMode) {
      WidgetMode.PROGRESS -> {
        val tracker = snapshot?.progress?.items?.find { it.id == configuration.progressId }
        renderProgress(views, snapshot, tracker, configuration.progressStyle)
        if (tracker != null) setOpenIntent(context, views, appWidgetId, "progress", tracker.id)
        else if (snapshot?.progress != null) setConfigureIntent(context, views, appWidgetId)
        else setOpenIntent(context, views, appWidgetId, "progress", null)
        return views
      }
      WidgetMode.PHIL_NOTES -> {
        val notes = snapshot?.philNotes?.items.orEmpty()
        val index = WidgetText.rotatingNoteIndex(notes.size, appWidgetId, WidgetStore.noteOffset(context, appWidgetId))
        val note = notes.getOrNull(index)
        renderTaskContent(views, snapshot, "PHIL’S NOTES", note?.text ?: if (snapshot == null) "Sign in to bring your notes here"
          else if (snapshot.philNotes == null) "Open the app to sync your notes" else "Your next life lesson belongs here",
          if (note != null) "${index + 1}/${notes.size} · Tap to read the full note" else "Tap to open Notes to Self")
        snapshot?.philNotes?.let { views.setTextViewText(R.id.widget_footer, WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id)) }
        setOpenIntent(context, views, appWidgetId, "notes", note?.id)
        views.setViewVisibility(R.id.widget_next_note, if (notes.size > 1) View.VISIBLE else View.GONE)
        val intent = Intent(OneBallWidgetProvider.ACTION_NEXT_NOTE).apply {
          component = appWidgetManager.getAppWidgetInfo(appWidgetId)?.provider
          putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
        }
        views.setOnClickPendingIntent(R.id.widget_next_note, PendingIntent.getBroadcast(context, appWidgetId, intent,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        return views
      }
      WidgetMode.STUDY_PLAN -> {
        renderStudy(views, snapshot)
        setOpenIntent(context, views, appWidgetId, "goal-calendar", null)
        return views
      }
      WidgetMode.FOCUS_TODAY -> {
        val total = snapshot?.focusToday
        val current = total != null && WidgetText.isCurrentCollectionDay(snapshot, total.dateKey, total.syncedAt)
        renderTaskContent(views, snapshot,
          if (current) "FOCUS TIME · ${WidgetText.taskDate(total!!.dateKey)}" else "FOCUS TIME TODAY",
          if (current) WidgetText.focusDuration(total!!.seconds) else "Open the app to sync",
          if (current) "${total!!.count} finished ${if (total.count == 1) "session" else "sessions"}" else "Saved sessions only · tap to refresh")
        total?.let { views.setTextViewText(R.id.widget_footer, WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id)) }
        setOpenIntent(context, views, appWidgetId, "focus-today", null)
        return views
      }
      else -> Unit
    }
    if (displayMode == WidgetMode.TOP_FIVE) {
      renderTopFive(views, snapshot)
      setOpenIntent(context, views, appWidgetId, DESTINATION_BOARD, null)
      return views
    }
    if (textCardMode) {
      when (displayMode) {
        WidgetMode.FROG -> renderFrog(views, snapshot)
        WidgetMode.TODAY_INTENTION -> renderIntention(views, snapshot)
        else -> renderWorkingOn(views, snapshot)
      }
      setOpenIntent(context, views, appWidgetId,
        if (displayMode == WidgetMode.WORKING_ON) DESTINATION_FOCUS else DESTINATION_BOARD, null)
      return views
    }
    if (snapshot == null) {
      renderEmpty(views)
      setOpenIntent(context, views, appWidgetId, DESTINATION_BOARD, null)
      return views
    }

    if (configuration.mode == WidgetMode.COUNTDOWN) {
      val countdown = snapshot.countdowns.firstOrNull { it.id == configuration.countdownId }
      if (countdown != null) {
        renderCountdown(views, countdown, configuration.hideCountdownTitle)
        setOpenIntent(context, views, appWidgetId, DESTINATION_COUNTDOWNS, countdown.id)
      } else {
        renderMissingCountdown(views)
        if (fixedMode == WidgetMode.COUNTDOWN) setConfigureIntent(context, views, appWidgetId)
        else setOpenIntent(context, views, appWidgetId, DESTINATION_COUNTDOWNS, null)
      }
    } else {
      val today = snapshot.today
      if (today == null) {
        renderEmpty(views)
      } else {
        renderToday(views, WidgetText.forCurrentDay(today, snapshot.timeZone), isWide)
      }
      setOpenIntent(context, views, appWidgetId, DESTINATION_BOARD, null)
    }
    return views
  }

  private fun renderFrog(views: RemoteViews, snapshot: WidgetSnapshot?) {
    val status = WidgetText.frogStatus(snapshot)
    val task = snapshot?.frog
    val title = when (status) {
      FrogStatus.READY, FrogStatus.COMPLETED -> task!!.title
      FrogStatus.SIGN_IN -> "Your frog belongs here"
      FrogStatus.NEEDS_SYNC -> "Open the app to sync your frog"
      FrogStatus.NEW_DAY -> "A fresh day, a fresh focus"
      FrogStatus.NOT_SET -> "What would make today 1% better?"
    }
    val subtitle = when (status) {
      FrogStatus.READY -> "One meaningful win · tap to open"
      FrogStatus.COMPLETED -> "✓ Finished · well done"
      FrogStatus.SIGN_IN -> "Tap to open the app and sign in"
      FrogStatus.NEEDS_SYNC, FrogStatus.NEW_DAY -> "Tap to refresh from your board"
      FrogStatus.NOT_SET -> "Tap to choose today’s frog"
    }
    // Launchers may delay periodic callbacks: date the cached task instead of claiming "today".
    val eyebrow = when (status) {
      FrogStatus.READY, FrogStatus.COMPLETED -> "🐸  YOUR FROG · ${WidgetText.taskDate(task!!.dateKey)}"
      else -> "🐸  YOUR FROG"
    }
    renderTaskContent(views, snapshot, eyebrow, title, subtitle)
  }

  private fun renderProgress(views: RemoteViews, snapshot: WidgetSnapshot?, tracker: ProgressSnapshot?, style: String) {
    val percent = tracker?.let { WidgetText.progress(it.current, it.target) } ?: 0
    views.setTextViewText(R.id.widget_eyebrow, tracker?.title ?: "YOUR PROGRESS")
    views.setTextViewText(R.id.widget_headline, tracker?.let { "${WidgetText.points(it.current)} / ${WidgetText.points(it.target)}" }
      ?: if (snapshot?.progress == null) "Open the app to sync" else "Choose a tracker")
    views.setTextViewText(R.id.widget_subtitle, tracker?.let { "${it.unit} · $percent%" } ?: "Tap to choose your goal")
    views.setTextViewText(R.id.widget_footer, snapshot?.progress?.let { WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id) }
      ?: "Syncs when you open the app")
    views.setProgressBar(R.id.widget_progress, 100, percent, false)
    views.setViewVisibility(R.id.widget_progress_ring, if (style == "ring" && tracker != null) View.VISIBLE else View.GONE)
    views.setViewVisibility(R.id.widget_progress, if (style == "ring" && tracker != null) View.GONE else View.VISIBLE)
    if (style == "ring" && tracker != null) {
      val bitmap = createBitmap(192, 192)
      val canvas = Canvas(bitmap)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.style = Paint.Style.STROKE; strokeWidth = 16f; strokeCap = Paint.Cap.ROUND }
      val bounds = RectF(16f, 16f, 176f, 176f)
      paint.color = "#F1D7E0".toColorInt(); canvas.drawOval(bounds, paint)
      paint.color = "#C0376A".toColorInt(); canvas.drawArc(bounds, -90f, percent * 3.6f, false, paint)
      views.setImageViewBitmap(R.id.widget_progress_ring, bitmap)
    }
    views.setContentDescription(R.id.widget_root, tracker?.let { "${it.title}. ${WidgetText.points(it.current)} of ${WidgetText.points(it.target)} ${it.unit}. Tap to update your count." }
      ?: "Open the app to choose a progress tracker")
  }

  private fun renderStudy(views: RemoteViews, snapshot: WidgetSnapshot?) {
    val plan = snapshot?.studyPlan
    val current = plan != null && WidgetText.isCurrentCollectionDay(snapshot, plan.dateKey, plan.syncedAt)
    val items = if (current) plan!!.items else emptyList()
    val heading = if (current) "STUDY PLAN · ${WidgetText.taskDate(plan!!.dateKey)}" else "TODAY’S STUDY PLAN"
    val subtitle = when {
      !current -> "Open the app to sync today’s plan"
      plan!!.total == 0 -> "Nothing planned today · tap to plan"
      plan.total > items.size -> "${plan.completed}/${plan.total} done · ${plan.total - items.size} more in app"
      else -> "${plan.completed}/${plan.total} done · tap to check off"
    }
    views.setTextViewText(R.id.widget_eyebrow, heading)
    views.setTextViewText(R.id.widget_subtitle, subtitle)
    views.setTextViewText(R.id.widget_footer, plan?.let { WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id) } ?: "Syncs when you open the app")
    listOf(R.id.widget_task_1, R.id.widget_task_2, R.id.widget_task_3, R.id.widget_task_4, R.id.widget_task_5).forEachIndexed { index, id ->
      val item = items.getOrNull(index)
      views.setTextViewText(id, item?.let { "${if (it.completed) "☑" else "☐"}  ${it.title}" } ?: "—")
      views.setTextColor(id, (if (item == null || item.completed) "#805C6D" else "#3B2430").toColorInt())
    }
    views.setContentDescription(R.id.widget_root, "$heading. $subtitle. " + items.joinToString(". ") { "${it.title}, ${if (it.completed) "done" else "not done"}" })
  }

  private fun renderTopFive(views: RemoteViews, snapshot: WidgetSnapshot?) {
    val status = WidgetText.topFiveStatus(snapshot)
    val topFive = snapshot?.topFive
    val tasks = topFive?.tasks.orEmpty()
    val heading = if (topFive != null) "ACTIVE TOP 5 · ${tasks.size}/5" else "ACTIVE TOP 5"
    val subtitle = when (status) {
      TopFiveStatus.SIGN_IN -> "Tap to open the app and sign in"
      TopFiveStatus.NEEDS_SYNC -> "Open the app to sync your Top 5"
      TopFiveStatus.EMPTY -> "Your board is clear. Tap to add one task."
      TopFiveStatus.READY -> "One task, one sitting.  ▶ = started"
    }
    views.setTextViewText(R.id.widget_eyebrow, heading)
    views.setTextViewText(R.id.widget_subtitle, subtitle)
    views.setTextViewText(R.id.widget_footer, topFive?.let {
      WidgetText.lastSynced(it.syncedAt, java.time.ZoneId.systemDefault().id)
    } ?: "Syncs when you open the app")
    val rowIds = listOf(R.id.widget_task_1, R.id.widget_task_2, R.id.widget_task_3, R.id.widget_task_4, R.id.widget_task_5)
    rowIds.forEachIndexed { index, id ->
      val task = tasks.getOrNull(index)
      views.setTextViewText(id, WidgetText.topFiveRow(task, index))
      views.setTextColor(id, (if (task == null) "#805C6D" else if (task.started) "#A13C64" else "#3B2430").toColorInt())
      views.setContentDescription(id, task?.let { "${index + 1}. ${it.title}. ${if (it.started) "Started" else "Not started"}." }
        ?: "Slot ${index + 1}, no task shown")
    }
    views.setContentDescription(R.id.widget_root,
      "$heading. $subtitle. " + tasks.joinToString(". ") { it.title } + ". Tap to open the Board.")
  }

  private fun renderWorkingOn(views: RemoteViews, snapshot: WidgetSnapshot?) {
    val status = WidgetText.workingOnStatus(snapshot)
    val title = when (status) {
      WorkingOnStatus.WORKING, WorkingOnStatus.PAUSED -> snapshot!!.workingOn!!.title
      WorkingOnStatus.SIGN_IN -> "Open the app and sign in"
      WorkingOnStatus.NEEDS_SYNC -> "Open the app to refresh your task"
      WorkingOnStatus.NOT_STARTED -> "Start one small task in Focus"
    }
    val eyebrow = when (status) {
      WorkingOnStatus.WORKING -> "WORKING ON NOW · ${WidgetText.taskDate(snapshot!!.today!!.dateKey)}"
      WorkingOnStatus.PAUSED -> "FOCUS PAUSED · ${WidgetText.taskDate(snapshot!!.today!!.dateKey)}"
      else -> "WORKING ON NOW"
    }
    renderTaskContent(views, snapshot, eyebrow, title, "One task, one sitting.")
  }

  private fun renderIntention(views: RemoteViews, snapshot: WidgetSnapshot?) {
    val status = WidgetText.intentionStatus(snapshot)
    val title = when (status) {
      IntentionStatus.READY -> snapshot!!.dailyIntention!!.text
      IntentionStatus.NOT_SET -> "No small step planned for today yet"
      IntentionStatus.SIGN_IN -> "Your next small step belongs here"
      IntentionStatus.NEEDS_SYNC -> "Open the app to sync your 1%"
    }
    val subtitle = when (status) {
      IntentionStatus.READY -> "You planned this for today. One small step."
      IntentionStatus.NOT_SET -> "Tap My 1% · edit yesterday’s next step"
      IntentionStatus.SIGN_IN -> "Tap to open the app and sign in"
      IntentionStatus.NEEDS_SYNC -> "Tap to refresh from My 1%"
    }
    val eyebrow = if (status == IntentionStatus.READY || status == IntentionStatus.NOT_SET) {
      "1%  YOUR SMALL STEP · ${WidgetText.taskDate(snapshot!!.dailyIntention!!.dateKey)}"
    } else "1%  YOUR SMALL STEP"
    renderTaskContent(views, snapshot, eyebrow, title, subtitle)
  }

  private fun renderTaskContent(
    views: RemoteViews,
    snapshot: WidgetSnapshot?,
    eyebrow: String,
    title: String,
    subtitle: String,
  ) {
    views.setTextViewText(R.id.widget_eyebrow, eyebrow)
    views.setTextViewText(R.id.widget_headline, title)
    views.setTextViewText(R.id.widget_subtitle, subtitle)
    views.setTextViewText(
      R.id.widget_footer,
      snapshot?.let { WidgetText.lastSynced(it.generatedAt, java.time.ZoneId.systemDefault().id) }
        ?: "Syncs when you open the app",
    )
    views.setContentDescription(R.id.widget_root, "$eyebrow. $title. $subtitle")
  }

  private fun renderToday(views: RemoteViews, today: TodaySnapshot, isWide: Boolean) {
    val points = WidgetText.points(today.points)
    val target = WidgetText.points(today.target)
    val remainingPoints = WidgetText.points((today.target - today.points).coerceAtLeast(0.0))
    val wins = if (today.completedCount == 1) "1 win" else "${today.completedCount} wins"

    views.setTextViewText(R.id.widget_eyebrow, "THIS IS HOW MUCH LIFE YOU LIVED TODAY")
    views.setTextViewText(R.id.widget_emoji, "💗")
    views.setTextViewText(R.id.widget_title, "One Ball at a Time")
    views.setTextViewText(R.id.widget_headline, "$points / $target pts")
    views.setTextViewText(
      R.id.widget_subtitle,
      if (today.points >= today.target) "$wins · daily target crushed" else "$wins · $remainingPoints pts to your goal",
    )
    views.setProgressBar(R.id.widget_progress, 100, WidgetText.progress(today.points, today.target), false)
    views.setTextViewText(R.id.widget_footer, "Tap to choose the next ball")
    views.setViewVisibility(R.id.widget_chronometer, if (isWide && today.dayEndsAt > System.currentTimeMillis()) View.VISIBLE else View.GONE)
    if (isWide && today.dayEndsAt > System.currentTimeMillis()) {
      applyCountdownChronometer(views, today.dayEndsAt, "Day ends in %s")
    }
    applyAccent(views, DEFAULT_ACCENT)
  }

  private fun renderCountdown(
    views: RemoteViews,
    countdown: CountdownSnapshot,
    hideTitle: Boolean,
  ) {
    val now = System.currentTimeMillis()
    val remaining = countdown.targetAt - now
    views.setTextViewText(R.id.widget_eyebrow, "THINGS WORTH LOOKING FORWARD TO")
    views.setTextViewText(R.id.widget_emoji, countdown.emoji)
    views.setTextViewText(R.id.widget_title, if (hideTitle) "Your countdown" else countdown.title)
    views.setTextViewText(R.id.widget_headline, WidgetText.countdownHeadline(countdown.targetAt, now))
    views.setTextViewText(
      R.id.widget_subtitle,
      "Target · ${WidgetText.targetDate(countdown.targetAt, java.time.ZoneId.systemDefault().id)}",
    )
    views.setProgressBar(
      R.id.widget_progress,
      100,
      WidgetText.timeProgress(countdown.startAt, countdown.targetAt, now),
      false,
    )
    views.setTextViewText(
      R.id.widget_footer,
      when {
        remaining <= 0L -> "Tap to edit or choose your next milestone"
        remaining <= DAY -> "Today. Make it count."
        else -> "Tap to open Countdown Court"
      },
    )
    // RemoteViews Chronometer keeps ticking into negative values after zero.
    // Static copy between provider refreshes is safer than ever showing -00:01.
    views.setViewVisibility(R.id.widget_chronometer, View.GONE)
    applyAccent(views, parseColor(countdown.color))
  }

  private fun renderEmpty(views: RemoteViews) {
    views.setTextViewText(R.id.widget_eyebrow, "ONE BALL AT A TIME")
    views.setTextViewText(R.id.widget_emoji, "🎀")
    views.setTextViewText(R.id.widget_title, "Open the app once")
    views.setTextViewText(R.id.widget_headline, "Your day belongs here")
    views.setTextViewText(R.id.widget_subtitle, "Sign in to bring your score and countdowns onto your Home Screen.")
    views.setTextViewText(R.id.widget_footer, "Tap to open")
    views.setProgressBar(R.id.widget_progress, 100, 0, false)
    views.setViewVisibility(R.id.widget_chronometer, View.GONE)
    applyAccent(views, DEFAULT_ACCENT)
  }

  private fun renderMissingCountdown(views: RemoteViews) {
    views.setTextViewText(R.id.widget_eyebrow, "COUNTDOWN COURT")
    views.setTextViewText(R.id.widget_emoji, "🎯")
    views.setTextViewText(R.id.widget_title, "Choose a countdown")
    views.setTextViewText(R.id.widget_headline, "Something good is coming")
    views.setTextViewText(R.id.widget_subtitle, "Choose a saved trip, interview or deadline.")
    views.setTextViewText(R.id.widget_footer, "Tap to choose")
    views.setProgressBar(R.id.widget_progress, 100, 0, false)
    views.setViewVisibility(R.id.widget_chronometer, View.GONE)
    applyAccent(views, DEFAULT_ACCENT)
  }

  private fun applyCountdownChronometer(views: RemoteViews, targetAt: Long, format: String) {
    val base = SystemClock.elapsedRealtime() + (targetAt - System.currentTimeMillis()).coerceAtLeast(0L)
    views.setChronometer(R.id.widget_chronometer, base, format, true)
    views.setChronometerCountDown(R.id.widget_chronometer, true)
  }

  private fun applyTheme(views: RemoteViews, theme: WidgetTheme) {
    val background =
      when (theme) {
        WidgetTheme.NOTEBOOK -> R.drawable.widget_bg_notebook
        WidgetTheme.PLAID -> R.drawable.widget_bg_plaid
        WidgetTheme.CLEAN -> R.drawable.widget_bg_clean
      }
    views.setInt(R.id.widget_surface, "setBackgroundResource", background)
    views.setViewVisibility(R.id.widget_grid_overlay, if (theme == WidgetTheme.CLEAN) View.GONE else View.VISIBLE)
    if (theme != WidgetTheme.CLEAN) {
      views.setImageViewResource(
        R.id.widget_grid_overlay,
        if (theme == WidgetTheme.PLAID) R.drawable.widget_grid_plaid else R.drawable.widget_grid_notebook,
      )
    }
  }

  private fun applyAccent(views: RemoteViews, accent: Int) {
    views.setTextColor(R.id.widget_headline, accent)
    views.setTextColor(R.id.widget_eyebrow, accent)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      views.setColorStateList(R.id.widget_progress, "setProgressTintList", android.content.res.ColorStateList.valueOf(accent))
    }
  }

  private fun setOpenIntent(
    context: Context,
    views: RemoteViews,
    appWidgetId: Int,
    destination: String,
    itemId: String?,
  ) {
    val intent =
      Intent(context, MainActivity::class.java).apply {
        action = "$ACTION_OPEN_FROM_WIDGET.$appWidgetId.$destination"
        putExtra(MainActivity.EXTRA_TAB, destination)
        itemId?.let {
          putExtra(if (destination == DESTINATION_COUNTDOWNS) MainActivity.EXTRA_COUNTDOWN_ID else MainActivity.EXTRA_ITEM_ID, it)
        }
        flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
      }
    val pendingIntent =
      PendingIntent.getActivity(
        context,
        appWidgetId,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    views.setOnClickPendingIntent(R.id.widget_root, pendingIntent)
  }

  private fun setConfigureIntent(context: Context, views: RemoteViews, appWidgetId: Int) {
    val intent = Intent(context, WidgetConfigActivity::class.java).apply {
      action = "$ACTION_OPEN_FROM_WIDGET.$appWidgetId.configure"
      putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId)
    }
    views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(
      context, appWidgetId, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    ))
  }

  private fun parseColor(value: String): Int = runCatching { value.toColorInt() }.getOrDefault(DEFAULT_ACCENT)

  const val DESTINATION_BOARD = "board"
  const val DESTINATION_FOCUS = "focus"
  const val DESTINATION_COUNTDOWNS = "countdowns"
  private const val ACTION_OPEN_FROM_WIDGET = "com.moningi.oneballatatime.OPEN_FROM_WIDGET"
  private const val DEFAULT_ACCENT = 0xFFD43F73.toInt()
}
