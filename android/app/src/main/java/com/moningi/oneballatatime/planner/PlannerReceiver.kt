package com.moningi.oneballatatime.planner

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class PlannerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (!PlannerReminders.enabled(context)) return
        if (intent.action == PlannerReminders.ACTION_SNOOZE) PlannerReminders.snooze(context, intent.getStringExtra("event"))
        val pending = goAsync()
        PlannerReminders.refresh(context) { pending.finish() }
    }
}
