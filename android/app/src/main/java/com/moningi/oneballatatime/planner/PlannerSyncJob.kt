package com.moningi.oneballatatime.planner

import android.app.job.JobParameters
import android.app.job.JobService

class PlannerSyncJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        PlannerReminders.refresh(this) { jobFinished(params, false) }
        return true
    }
    override fun onStopJob(params: JobParameters): Boolean = true
}
