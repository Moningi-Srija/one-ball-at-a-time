const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, 'android/app/src/main');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const manifest = read('AndroidManifest.xml');
const receivers = [...manifest.matchAll(/<receiver\b[\s\S]*?<\/receiver>/g)].map(match => match[0]).filter(receiver => receiver.includes('android.appwidget.provider'));
const kotlin = file => read(`java/com/moningi/oneballatatime/widget/${file}.kt`);

const entries = [
  ['OneBallWidgetProvider', 'widget_name', 'one_ball_widget_info'],
  ['FocusTaskWidgetProvider', 'widget_focus_name', 'widget_focus_info'],
  ['LifeTodayWidgetProvider', 'widget_life_name', 'widget_life_info'],
  ['FrogWidgetProvider', 'widget_frog_name', 'widget_frog_info'],
  ['CountdownWidgetProvider', 'widget_countdown_name', 'widget_countdown_info'],
  ['TodayIntentionWidgetProvider', 'widget_intention_name', 'widget_intention_info'],
  ['TopFiveWidgetProvider', 'widget_top_five_name', 'widget_top_five_info'],
  ['ProgressWidgetProvider', 'widget_progress_name', 'widget_progress_info'],
  ['PhilNotesWidgetProvider', 'widget_phil_notes_name', 'widget_phil_notes_info'],
  ['StudyPlanWidgetProvider', 'widget_study_name', 'widget_study_info'],
  ['FocusTodayWidgetProvider', 'widget_focus_today_name', 'widget_focus_today_info'],
  ...['Day', 'Week', 'Month', 'All'].map(period => [`Expense${period}WidgetProvider`, `widget_expense_${period.toLowerCase()}_name`, `widget_expense_${period.toLowerCase()}_info`]),
];

test('all fifteen widget entries have distinct labels, registered providers and packaged previews', () => {
  assert.equal(receivers.length, entries.length);
  const strings = read('res/values/widget_strings.xml');
  const labels = new Set();
  for (const [provider, label, metadata] of entries) {
    const matches = receivers.filter(receiver => receiver.includes(`android:name=".widget.${provider}"`));
    assert.equal(matches.length, 1, provider);
    const receiver = matches[0];
    assert.ok(receiver.includes(`android:label="@string/${label}"`));
    assert.ok(receiver.includes(`android:resource="@xml/${metadata}"`));
    assert.match(receiver, /android:exported="false"/);
    for (const action of ['APPWIDGET_UPDATE', 'DATE_CHANGED', 'TIME_SET', 'TIMEZONE_CHANGED']) {
      assert.ok(receiver.includes(`.${action}"`), `${provider}: ${action}`);
    }
    const value = strings.match(new RegExp(`<string name="${label}">([^<]+)</string>`))?.[1];
    assert.ok(value, label);
    assert.ok(!labels.has(value), `duplicate picker label ${value}`);
    labels.add(value);
    const xml = read(`res/xml/${metadata}.xml`);
    for (const attribute of ['initialLayout', 'previewLayout']) {
      const layout = xml.match(new RegExp(`android:${attribute}="@layout/([^"\\s]+)"`))?.[1];
      assert.ok(layout, `${metadata}: ${attribute}`);
      assert.ok(fs.existsSync(path.join(root, `res/layout/${layout}.xml`)));
    }
  }
});

test('task, score and frog picker entries need no configuration screen; countdown selection is required', () => {
  for (const name of ['focus', 'life', 'frog', 'intention', 'top_five', 'phil_notes', 'study', 'focus_today', 'expense_day', 'expense_week', 'expense_month', 'expense_all']) {
    assert.doesNotMatch(read(`res/xml/widget_${name}_info.xml`), /android:configure=/);
  }
  const countdown = read('res/xml/widget_countdown_info.xml');
  assert.match(countdown, /android:configure="com\.moningi\.oneballatatime\.widget\.WidgetConfigActivity"/);
  assert.match(countdown, /android:widgetFeatures="reconfigurable"/);
  assert.doesNotMatch(countdown, /configuration_optional/);
});

test('the existing bridge refreshes the complete provider registry and rendering resolves provider mode first', () => {
  assert.match(read('java/com/moningi/oneballatatime/MainActivity.kt'), /OneBallWidgetProvider\.updateAll\(applicationContext\)/);
  assert.match(kotlin('OneBallWidgetProvider'), /WidgetProviders\.providerClasses\.forEach/);
  assert.match(kotlin('OneBallWidgetProvider'), /getAppWidgetIds\(ComponentName\(context, provider\)\)/);
  assert.match(kotlin('OneBallWidgetProvider'), /getAppWidgetIds\(ComponentName\(context, javaClass\)\)/);
  assert.match(kotlin('WidgetRenderer'), /fixedModeFor\(appWidgetManager\.getAppWidgetInfo\(appWidgetId\)\?\.provider\?\.className\)/);
  assert.match(kotlin('WidgetRenderer'), /readConfiguration\(context, appWidgetId, fixedMode\)/);
  assert.match(kotlin('WidgetRenderer'), /if \(fixedMode == WidgetMode.COUNTDOWN\) setConfigureIntent/);
});

test('countdown-only setup cannot silently create a score or frog widget without a selected countdown', () => {
  const source = kotlin('WidgetConfigActivity');
  assert.match(source, /if \(!WidgetProviders\.isKnownProvider\(providerName\)\)/);
  assert.match(source, /val countdownOnly = fixedMode == WidgetMode.COUNTDOWN/);
  assert.match(source, /countdownOnly -> selectedCountdownView \?: View.NO_ID/);
  assert.match(source, /addButton.isEnabled = \(!countdownOnly \|\| hasCountdown\) && \(!progressOnly \|\| hasProgress\)/);
  assert.match(source, /if \(countdownOnly && countdownId == null\) return@setOnClickListener/);
  assert.match(source, /mode = fixedMode \?: when/);
});

test('Top 5 has exactly five resizable rows and a Board-only tap action', () => {
  const layout = read('res/layout/widget_top_five.xml');
  const rows = [...layout.matchAll(/android:id="@\+id\/widget_task_(\d)"/g)].map(match => match[1]);
  assert.deepEqual(rows, ['1', '2', '3', '4', '5']);
  assert.match(read('res/xml/widget_top_five_info.xml'), /android:resizeMode="horizontal\|vertical"/);
  assert.match(kotlin('WidgetRenderer'), /displayMode == WidgetMode.TOP_FIVE \|\| displayMode == WidgetMode.STUDY_PLAN -> R.layout.widget_top_five/);
  assert.match(kotlin('WidgetRenderer'), /renderTopFive\(views, snapshot\)\s+setOpenIntent\(context, views, appWidgetId, DESTINATION_BOARD, null\)/);
  assert.match(kotlin('WidgetRenderer'), /WidgetText.lastSynced\(it.syncedAt/);
});

test('Progress requires a saved tracker selection and supports a separate bar/ring preference', () => {
  const metadata = read('res/xml/widget_progress_info.xml');
  assert.match(metadata, /android:configure="com\.moningi\.oneballatatime\.widget\.WidgetConfigActivity"/);
  assert.doesNotMatch(metadata, /configuration_optional/);
  const setup = kotlin('WidgetConfigActivity');
  assert.match(setup, /val progressOnly = fixedMode == WidgetMode.PROGRESS/);
  assert.match(setup, /if \(progressOnly && progressId == null\) return@setOnClickListener/);
  assert.match(setup, /progressStyle =/);
  assert.match(kotlin('WidgetRenderer'), /setOpenIntent\(context, views, appWidgetId, "progress", tracker.id\)/);
});

test('Next note stays within its registered widget provider and daily widgets link to their own views', () => {
  const provider = kotlin('OneBallWidgetProvider');
  const renderer = kotlin('WidgetRenderer');
  assert.match(provider, /ACTION_NEXT_NOTE/);
  assert.match(provider, /provider == javaClass.name/);
  assert.match(renderer, /component = appWidgetManager.getAppWidgetInfo\(appWidgetId\)\?\.provider/);
  assert.match(renderer, /setOpenIntent\(context, views, appWidgetId, "goal-calendar", null\)/);
  assert.match(renderer, /setOpenIntent\(context, views, appWidgetId, "focus-today", null\)/);
  const activity = read('java/com/moningi/oneballatatime/MainActivity.kt');
  assert.match(activity, /requestedTab == "focus-today"\) appendQueryParameter\("period", "day"\)/);
  assert.match(activity, /requestedTab == "goal-calendar"\) appendQueryParameter\("day", "today"\)/);
});

test('four expense widgets have compact resizable layouts and period-specific ledger taps', () => {
  for (const period of ['day', 'week', 'month', 'all']) {
    const xml = read(`res/xml/widget_expense_${period}_info.xml`);
    assert.match(xml, /android:targetCellWidth="2"/);
    assert.match(xml, /android:targetCellHeight="2"/);
    assert.match(xml, /android:resizeMode="horizontal\|vertical"/);
    assert.doesNotMatch(xml, /android:configure=/);
  }
  assert.match(kotlin('WidgetRenderer'), /setOpenIntent\(context, views, appWidgetId, "expenses-\$expensePeriod", null\)/);
  assert.match(kotlin('WidgetRenderer'), /expensePeriod == "all" \|\| WidgetText.isCurrentCollectionDay/);
  const activity = read('java/com/moningi/oneballatatime/MainActivity.kt');
  assert.match(activity, /it.startsWith\("expenses-"\) -> "expenses"/);
  assert.match(activity, /appendQueryParameter\("period", requestedTab.removePrefix\("expenses-"\)\)/);
});
