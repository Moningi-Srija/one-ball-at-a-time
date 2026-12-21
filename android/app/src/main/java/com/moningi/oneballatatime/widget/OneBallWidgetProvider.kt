package com.moningi.oneballatatime.widget

import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Bundle

open class OneBallWidgetProvider : AppWidgetProvider() {
  override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
    appWidgetIds.forEach { update(context, appWidgetManager, it) }
  }

  override fun onAppWidgetOptionsChanged(
    context: Context,
    appWidgetManager: AppWidgetManager,
    appWidgetId: Int,
    newOptions: Bundle,
  ) {
    update(context, appWidgetManager, appWidgetId)
  }

  override fun onDeleted(context: Context, appWidgetIds: IntArray) {
    appWidgetIds.forEach { WidgetStore.deleteConfiguration(context, it) }
  }

  override fun onReceive(context: Context, intent: Intent) {
    super.onReceive(context, intent)
    if (intent.action == ACTION_NEXT_NOTE) {
      val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID)
      val manager = AppWidgetManager.getInstance(context)
      val provider = manager.getAppWidgetInfo(id)?.provider?.className
      if (provider == javaClass.name && WidgetStore.readConfiguration(context, id, WidgetProviders.fixedModeFor(provider)).mode == WidgetMode.PHIL_NOTES) {
        WidgetStore.nextNote(context, id)
        update(context, manager, id)
      }
      return
    }
    if (
      intent.action == Intent.ACTION_DATE_CHANGED ||
        intent.action == Intent.ACTION_TIME_CHANGED ||
        intent.action == Intent.ACTION_TIMEZONE_CHANGED
    ) {
      // Each receiver gets this broadcast. Refresh only its own instances here.
      val manager = AppWidgetManager.getInstance(context)
      onUpdate(context, manager, manager.getAppWidgetIds(ComponentName(context, javaClass)))
    }
  }

  companion object {
    const val ACTION_NEXT_NOTE = "com.moningi.oneballatatime.NEXT_WIDGET_NOTE"
    fun updateAll(context: Context) {
      val manager = AppWidgetManager.getInstance(context)
      WidgetProviders.providerClasses.forEach { provider ->
        manager.getAppWidgetIds(ComponentName(context, provider)).forEach { update(context, manager, it) }
      }
    }

    fun update(context: Context, appWidgetId: Int) {
      update(context, AppWidgetManager.getInstance(context), appWidgetId)
    }

    private fun update(context: Context, manager: AppWidgetManager, appWidgetId: Int) {
      manager.updateAppWidget(appWidgetId, WidgetRenderer.render(context, manager, appWidgetId))
    }
  }
}
