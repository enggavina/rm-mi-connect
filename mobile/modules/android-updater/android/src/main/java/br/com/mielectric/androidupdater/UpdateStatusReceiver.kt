package br.com.mielectric.androidupdater

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import kotlinx.coroutines.CompletableDeferred
import java.util.concurrent.ConcurrentHashMap

class UpdateStatusReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != ACTION) return
    val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    callbacks[sessionId]?.complete(intent)
  }

  companion object {
    internal const val ACTION = "br.com.mielectric.androidupdater.INSTALL_STATUS"
    internal val callbacks = ConcurrentHashMap<Int, CompletableDeferred<Intent>>()
  }
}
