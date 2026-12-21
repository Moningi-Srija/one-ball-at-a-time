package com.moningi.oneballatatime.widget

import android.app.Activity
import android.appwidget.AppWidgetManager
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.RadioGroup
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.moningi.oneballatatime.MainActivity
import com.moningi.oneballatatime.R

/** Lets every Home Screen widget independently choose its content and paper style. */
class WidgetConfigActivity : Activity() {
    private var appWidgetId = AppWidgetManager.INVALID_APPWIDGET_ID
    private val countdownChoiceByViewId = mutableMapOf<Int, String>()
    private val progressChoiceByViewId = mutableMapOf<Int, String>()
    private var renderedSnapshotAt: Long? = null
    private var fixedMode: WidgetMode? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setResult(RESULT_CANCELED)

        appWidgetId = intent?.getIntExtra(
            AppWidgetManager.EXTRA_APPWIDGET_ID,
            AppWidgetManager.INVALID_APPWIDGET_ID,
        ) ?: AppWidgetManager.INVALID_APPWIDGET_ID
        if (appWidgetId == AppWidgetManager.INVALID_APPWIDGET_ID) {
            finish()
            return
        }
        val providerName = AppWidgetManager.getInstance(this).getAppWidgetInfo(appWidgetId)?.provider?.className
        if (!WidgetProviders.isKnownProvider(providerName)) {
            finish()
            return
        }
        fixedMode = WidgetProviders.fixedModeFor(providerName)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            isAppearanceLightStatusBars = true
            isAppearanceLightNavigationBars = true
        }
        setContentView(buildContent())
    }

    override fun onResume() {
        super.onResume()
        val latestSnapshotAt = WidgetStore.readSnapshot(this)?.generatedAt
        if (latestSnapshotAt != renderedSnapshotAt) setContentView(buildContent())
    }

    private fun buildContent(): View {
        countdownChoiceByViewId.clear()
        progressChoiceByViewId.clear()
        val saved = WidgetStore.readConfiguration(this, appWidgetId, fixedMode)
        val countdownOnly = fixedMode == WidgetMode.COUNTDOWN
        val progressOnly = fixedMode == WidgetMode.PROGRESS
        val snapshot = WidgetStore.readSnapshot(this)
        renderedSnapshotAt = snapshot?.generatedAt
        val scroll = ScrollView(this).apply {
            setBackgroundColor(PAPER)
            clipToPadding = false
            ViewCompat.setOnApplyWindowInsetsListener(this) { view, insets ->
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout(),
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                insets
            }
        }
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(32), dp(24), dp(32))
        }

        content.addView(label("ONE BALL AT A TIME", 13f, PINK, Typeface.BOLD))
        content.addView(label(if (countdownOnly) "Choose your countdown" else if (progressOnly) "Choose your progress tracker" else "Choose your Home Screen view", 28f, INK, Typeface.BOLD).withMargins(top = 8))
        content.addView(
            label(
                if (countdownOnly) "Keep an interview, trip or deadline in sight. Add another Countdown widget for another event."
                else if (progressOnly) "Choose one saved goal. Add another Progress widget to follow another goal. Tap it to update your count in the app."
                else "Keep one task in sight. You can add more copies for your frog, daily score or a countdown, too.",
                16f,
                MUTED,
            ).withMargins(top = 10, bottom = 24),
        )

        content.addView(label("WHAT SHOULD IT SHOW?", 12f, PINK, Typeface.BOLD))
        val choices = RadioGroup(this).apply {
            orientation = RadioGroup.VERTICAL
            setPadding(0, dp(6), 0, dp(10))
        }
        val workingOnChoice = radio("✍️  Focus, then frog")
        val todayChoice = radio("💗  Today’s score")
        val frogChoice = radio("🐸  Today’s frog")
        val intentionChoice = radio("1%  Today’s small step")
        val topFiveChoice = radio("☷  Top 5 tasks")
        val notesChoice = radio("✎  Phil’s notes")
        val studyChoice = radio("☑  Today’s study plan")
        val focusTodayChoice = radio("◷  Focus time today")
        val expenseChoices = listOf(
            WidgetMode.EXPENSE_DAY to radio("₹  Spending today"),
            WidgetMode.EXPENSE_WEEK to radio("₹  Spending this week"),
            WidgetMode.EXPENSE_MONTH to radio("₹  Spending this month"),
            WidgetMode.EXPENSE_ALL to radio("₹  Spending all time"),
        )
        if (!countdownOnly && !progressOnly) {
            choices.addView(workingOnChoice)
            choices.addView(todayChoice)
            choices.addView(frogChoice)
            choices.addView(intentionChoice)
            choices.addView(topFiveChoice)
            choices.addView(notesChoice)
            choices.addView(studyChoice)
            choices.addView(focusTodayChoice)
            expenseChoices.forEach { choices.addView(it.second) }
        }

        if (!progressOnly) snapshot?.countdowns
            ?.sortedWith(compareBy<CountdownSnapshot> { it.targetAt < System.currentTimeMillis() }.thenBy { it.targetAt })
            ?.forEach { countdown ->
                val choice = radio("${countdown.emoji}  ${countdown.title}")
                countdownChoiceByViewId[choice.id] = countdown.id
                choices.addView(choice)
            }
        if (!countdownOnly) snapshot?.progress?.items?.forEach { tracker ->
            val choice = radio("↗ ${tracker.title} · ${WidgetText.points(tracker.current)} / ${WidgetText.points(tracker.target)}")
            progressChoiceByViewId[choice.id] = tracker.id
            choices.addView(choice)
        }

        val selectedCountdownView = countdownChoiceByViewId.entries
            .firstOrNull { it.value == saved.countdownId }
            ?.key
        val selectedProgressView = progressChoiceByViewId.entries.firstOrNull { it.value == saved.progressId }?.key
        choices.check(
            when {
                countdownOnly -> selectedCountdownView ?: View.NO_ID
                progressOnly -> selectedProgressView ?: View.NO_ID
                saved.mode == WidgetMode.WORKING_ON -> workingOnChoice.id
                saved.mode == WidgetMode.FROG -> frogChoice.id
                saved.mode == WidgetMode.TODAY_INTENTION -> intentionChoice.id
                saved.mode == WidgetMode.TOP_FIVE -> topFiveChoice.id
                saved.mode == WidgetMode.PHIL_NOTES -> notesChoice.id
                saved.mode == WidgetMode.STUDY_PLAN -> studyChoice.id
                saved.mode == WidgetMode.FOCUS_TODAY -> focusTodayChoice.id
                WidgetText.expensePeriod(saved.mode) != null -> expenseChoices.first { it.first == saved.mode }.second.id
                saved.mode == WidgetMode.PROGRESS && selectedProgressView != null -> selectedProgressView
                saved.mode == WidgetMode.COUNTDOWN && selectedCountdownView != null -> selectedCountdownView
                else -> todayChoice.id
            },
        )
        content.addView(choices)

        if (snapshot == null || (countdownOnly && snapshot.countdowns.isEmpty()) || (progressOnly && snapshot.progress?.items.isNullOrEmpty())) {
            content.addView(
                label(
                    if (snapshot == null) "Open the app and sign in once to sync your task, frog, score and countdowns. Your PIN and task notes never enter the widget snapshot."
                    else if (progressOnly) "No synced trackers yet. Open Progress in the app and create or refresh a goal, then return to choose it."
                    else "No saved countdowns yet. Create one in the app, then return here to choose it.",
                    14f,
                    MUTED,
                ).card().withMargins(bottom = 20),
            )
            content.addView(Button(this).apply {
                text = getString(R.string.widget_config_open_app)
                isAllCaps = false
                setTextColor(PINK)
                backgroundTintList = ColorStateList.valueOf(Color.WHITE)
                setOnClickListener { startActivity(Intent(this@WidgetConfigActivity, MainActivity::class.java).apply {
                    if (countdownOnly) putExtra(MainActivity.EXTRA_TAB, WidgetRenderer.DESTINATION_COUNTDOWNS)
                    if (progressOnly) putExtra(MainActivity.EXTRA_TAB, "progress")
                }) }
            })
        }

        if (!countdownOnly && !progressOnly) content.addView(label(
            "Focus, then frog shows your active Focus task, including when paused. When no session is active, it shows today’s frog instead. If no frog is chosen, tap to choose one. Keep it small enough for one sitting. Titles are visible on your Home Screen; changes sync when you open the app, not continuously in the background.",
            14f,
            MUTED,
        ).withMargins(top = 14, bottom = 6))

        content.addView(label("PAPER STYLE", 12f, PINK, Typeface.BOLD).withMargins(top = 18, bottom = 6))
        val themes = Spinner(this).apply {
            adapter = ArrayAdapter(
                this@WidgetConfigActivity,
                android.R.layout.simple_spinner_dropdown_item,
                listOf("Pink notebook", "Pink plaid", "Clean paper"),
            )
            setSelection(
                when (saved.theme) {
                    WidgetTheme.NOTEBOOK -> 0
                    WidgetTheme.PLAID -> 1
                    WidgetTheme.CLEAN -> 2
                },
            )
        }
        content.addView(themes)

        val progressLookLabel = label("PROGRESS LOOK", 12f, PINK, Typeface.BOLD).withMargins(top = 18)
        val progressLook = Spinner(this).apply {
            adapter = ArrayAdapter(this@WidgetConfigActivity, android.R.layout.simple_spinner_dropdown_item, listOf("Progress ring", "Progress bar"))
            setSelection(if (saved.progressStyle == "bar") 1 else 0)
        }
        content.addView(progressLookLabel)
        content.addView(progressLook)

        val hideTitle = CheckBox(this).apply {
            text = getString(R.string.widget_config_hide_title)
            textSize = 14f
            setTextColor(INK)
            isChecked = saved.hideCountdownTitle
            buttonTintList = ColorStateList.valueOf(PINK)
            setPadding(0, dp(10), 0, dp(12))
        }
        content.addView(hideTitle)
        val addButton = Button(this).apply {
            text = getString(R.string.widget_config_add)
            isAllCaps = false
            textSize = 16f
            setTextColor(Color.WHITE)
            backgroundTintList = ColorStateList.valueOf(PINK)
            setPadding(dp(16), dp(12), dp(16), dp(12))
            setOnClickListener {
                val countdownId = countdownChoiceByViewId[choices.checkedRadioButtonId]
                val progressId = progressChoiceByViewId[choices.checkedRadioButtonId]
                if (countdownOnly && countdownId == null) return@setOnClickListener
                if (progressOnly && progressId == null) return@setOnClickListener
                val theme = when (themes.selectedItemPosition) {
                    1 -> WidgetTheme.PLAID
                    2 -> WidgetTheme.CLEAN
                    else -> WidgetTheme.NOTEBOOK
                }
                WidgetStore.saveConfiguration(
                    this@WidgetConfigActivity,
                    appWidgetId,
                    WidgetConfiguration(
                        mode = fixedMode ?: when {
                            expenseChoices.any { it.second.id == choices.checkedRadioButtonId } -> expenseChoices.first { it.second.id == choices.checkedRadioButtonId }.first
                            choices.checkedRadioButtonId == workingOnChoice.id -> WidgetMode.WORKING_ON
                            choices.checkedRadioButtonId == frogChoice.id -> WidgetMode.FROG
                            choices.checkedRadioButtonId == intentionChoice.id -> WidgetMode.TODAY_INTENTION
                            choices.checkedRadioButtonId == topFiveChoice.id -> WidgetMode.TOP_FIVE
                            choices.checkedRadioButtonId == notesChoice.id -> WidgetMode.PHIL_NOTES
                            choices.checkedRadioButtonId == studyChoice.id -> WidgetMode.STUDY_PLAN
                            choices.checkedRadioButtonId == focusTodayChoice.id -> WidgetMode.FOCUS_TODAY
                            countdownId != null -> WidgetMode.COUNTDOWN
                            progressId != null -> WidgetMode.PROGRESS
                            else -> WidgetMode.TODAY
                        },
                        countdownId = countdownId,
                        theme = theme,
                        hideCountdownTitle = hideTitle.isChecked,
                        progressId = progressId,
                        progressStyle = if (progressLook.selectedItemPosition == 1) "bar" else "ring",
                    ),
                )
                OneBallWidgetProvider.update(this@WidgetConfigActivity, appWidgetId)
                setResult(
                    RESULT_OK,
                    Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, appWidgetId),
                )
                finish()
            }
        }
        fun updateSelection() {
            val hasCountdown = countdownChoiceByViewId.containsKey(choices.checkedRadioButtonId)
            val hasProgress = progressChoiceByViewId.containsKey(choices.checkedRadioButtonId)
            hideTitle.visibility = if (hasCountdown) View.VISIBLE else View.GONE
            progressLookLabel.visibility = if (hasProgress) View.VISIBLE else View.GONE
            progressLook.visibility = if (hasProgress) View.VISIBLE else View.GONE
            addButton.isEnabled = (!countdownOnly || hasCountdown) && (!progressOnly || hasProgress)
        }
        choices.setOnCheckedChangeListener { _, _ -> updateSelection() }
        updateSelection()
        content.addView(addButton.withMargins(top = 10))

        scroll.addView(content)
        return scroll
    }

    private fun label(text: String, size: Float, color: Int, style: Int = Typeface.NORMAL) =
        TextView(this).apply {
            this.text = text
            textSize = size
            setTextColor(color)
            setTypeface(typeface, style)
            setLineSpacing(0f, 1.12f)
        }

    private fun radio(text: String) = RadioButton(this).apply {
        id = View.generateViewId()
        this.text = text
        textSize = 16f
        setTextColor(INK)
        buttonTintList = ColorStateList.valueOf(PINK)
        setPadding(0, dp(8), 0, dp(8))
    }

    private fun TextView.card(): TextView = apply {
        setPadding(dp(16), dp(14), dp(16), dp(14))
        background = GradientDrawable().apply {
            setColor(Color.WHITE)
            cornerRadius = dp(14).toFloat()
            setStroke(dp(1), GRID)
        }
    }

    private fun <T : View> T.withMargins(
        top: Int = 0,
        bottom: Int = 0,
    ): T = apply {
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply {
            topMargin = dp(top)
            bottomMargin = dp(bottom)
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    companion object {
        private val PAPER = Color.rgb(255, 248, 251)
        private val GRID = Color.rgb(240, 194, 212)
        private val PINK = Color.rgb(192, 55, 106)
        private val INK = Color.rgb(64, 38, 49)
        private val MUTED = Color.rgb(120, 83, 98)
    }
}
