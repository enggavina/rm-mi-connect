package br.com.mielectric.androidupdater

import android.app.Activity
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

private const val CACHE_FILE = "em-android-update.apk"
private const val DOWNLOAD_TIMEOUT_MS = 180_000L
private const val INSTALL_CALLBACK_TIMEOUT_MS = 20_000L

private data class PreparedUpdate(val sha256: String, val bytes: Int, val build: Int, val file: File)

class AndroidUpdaterModule : Module() {
  private val updateLock = Mutex()
  private var preparedUpdate: PreparedUpdate? = null

  override fun definition() = ModuleDefinition {
    Name("EmAndroidUpdater")

    Function("getInstallSourceAllowed") {
      installSourceAllowed(requireContext())
    }

    AsyncFunction("openInstallSourceSettings") Coroutine { ->
      withContext(Dispatchers.Main) {
        val context = requireContext()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
          updateError("INSTALLATION", "A atualização pelo EM requer Android 8 ou superior.")
        }
        val settings = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        // A policy on the device can make this settings screen unavailable.
        try {
          foregroundActivity().startActivity(settings)
        } catch (_: android.content.ActivityNotFoundException) {
          updateError("INSTALLATION", "O Android não disponibilizou a autorização de instalação para o EM.")
        }
      }
    }

    AsyncFunction("downloadUpdate") Coroutine { url: String, sha256: String, bytes: Int, build: Int, origin: String ->
      withContext(Dispatchers.IO) {
        updateLock.withLock {
          val context = requireContext()
          val apk = File(context.cacheDir, CACHE_FILE)
          preparedUpdate = null
          apk.delete()

          val source = signedUpdateUrl(url, origin, sha256)
            ?: updateError("DOWNLOAD", "O endereço da atualização do EM é inválido.")
          if (bytes !in 1..MAX_UPDATE_BYTES || build !in 1..2_100_000_000 || build <= installedBuild(context)) {
            updateError("DOWNLOAD", "A versão ou o tamanho do APK não permite esta atualização.")
          }
          try {
            downloadApk(source, apk, bytes, sha256)
            verifyApk(context, apk, build)
            preparedUpdate = PreparedUpdate(sha256, bytes, build, apk)
          } finally {
            if (preparedUpdate == null) apk.delete()
          }
        }
      }
    }

    AsyncFunction("discardDownloadedUpdate") Coroutine { ->
      withContext(Dispatchers.IO) {
        updateLock.withLock {
          preparedUpdate = null
          File(requireContext().cacheDir, CACHE_FILE).delete()
          Unit
        }
      }
    }

    AsyncFunction("installDownloadedUpdate") Coroutine { sha256: String, build: Int ->
      withContext(Dispatchers.IO) {
        updateLock.withLock {
          val context = requireContext()
          val update = preparedUpdate?.takeIf {
            it.sha256 == sha256 && it.build == build && it.file.length() == it.bytes.toLong()
          } ?: updateError("DOWNLOAD", "Baixe a atualização novamente para continuar.")
          if (!installSourceAllowed(context)) {
            updateError("PERMISSION", "Autorize o EM a solicitar a instalação nas configurações do Android.")
          }
          if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            val policy = context.getSystemService(DevicePolicyManager::class.java)
            if (policy?.isDeviceOwnerApp(context.packageName) == true || policy?.isProfileOwnerApp(context.packageName) == true) {
              updateError("INSTALLATION", "Este Android não oferece confirmação de atualização para o perfil gerenciado pelo EM.")
            }
          }
          verifyApk(context, update.file, build)
          withContext(Dispatchers.Main) { foregroundActivity() }
          requestInstallation(context, update)
        }
      }
    }
  }

  private fun requireContext(): Context = appContext.reactContext
    ?: updateError("INSTALLATION", "Abra o EM para continuar com a atualização.")

  private fun foregroundActivity(): Activity {
    val activity = appContext.currentActivity
    if (activity == null || activity.isFinishing || activity.isDestroyed || activity !is LifecycleOwner ||
      !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
      updateError("FOREGROUND", "Volte ao EM e toque em instalar atualização novamente.")
    }
    return activity
  }

  private suspend fun requestInstallation(context: Context, update: PreparedUpdate) {
    val installer = context.packageManager.packageInstaller
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
      setAppPackageName(context.packageName)
      setSize(update.bytes.toLong())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
      }
    }
    val id = try {
      installer.createSession(params)
    } catch (_: Exception) {
      updateError("INSTALLATION", "O Android não conseguiu preparar a instalação. Verifique o espaço disponível.")
    }

    val result = CompletableDeferred<Intent>()
    UpdateStatusReceiver.callbacks[id] = result
    var callback: PendingIntent? = null
    var confirmationOpened = false
    try {
      val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0
      callback = PendingIntent.getBroadcast(
        context,
        id,
        Intent(context, UpdateStatusReceiver::class.java).setAction(UpdateStatusReceiver.ACTION),
        flags,
      )
      val statusSender = callback.intentSender
      installer.openSession(id).use { session ->
        session.openWrite("base.apk", 0, update.bytes.toLong()).use { output ->
          update.file.inputStream().use { input -> input.copyTo(output) }
          session.fsync(output)
        }
        withContext(Dispatchers.Main) {
          foregroundActivity()
          session.commit(statusSender)
        }
      }
      val response = withTimeoutOrNull(INSTALL_CALLBACK_TIMEOUT_MS) { result.await() }
        ?: updateError("INSTALLATION", "O Android demorou para abrir a confirmação. Tente novamente.")
      if (response.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE) != PackageInstaller.STATUS_PENDING_USER_ACTION) {
        updateError("INSTALLATION", "O Android não liberou a confirmação da atualização.")
      }
      @Suppress("DEPRECATION")
      val confirmation = response.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
        ?: updateError("INSTALLATION", "O Android não retornou a tela de confirmação da atualização.")
      withContext(Dispatchers.Main) {
        foregroundActivity().startActivity(confirmation)
        confirmationOpened = true
      }
    } catch (error: CancellationException) {
      throw error
    } catch (error: CodedException) {
      throw error
    } catch (_: Exception) {
      updateError("INSTALLATION", "O Android não conseguiu abrir a atualização do EM.")
    } finally {
      UpdateStatusReceiver.callbacks.remove(id)
      callback?.cancel()
      if (!confirmationOpened) runCatching { installer.abandonSession(id) }
    }
  }
}

private fun installSourceAllowed(context: Context): Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
  context.packageManager.canRequestPackageInstalls()

private fun downloadApk(url: URL, file: File, bytes: Int, sha256: String) {
  val connection = url.openConnection() as HttpURLConnection
  try {
    val deadline = SystemClock.elapsedRealtime() + DOWNLOAD_TIMEOUT_MS
    connection.instanceFollowRedirects = false
    connection.useCaches = false
    connection.connectTimeout = 10_000
    connection.readTimeout = 15_000
    connection.setRequestProperty("Accept-Encoding", "identity")
    if (connection.responseCode != HttpURLConnection.HTTP_OK ||
      (connection.contentLengthLong >= 0 && connection.contentLengthLong != bytes.toLong())) {
      updateError("DOWNLOAD", "O download do APK expirou ou não corresponde à versão publicada.")
    }
    connection.inputStream.use { input ->
      file.outputStream().buffered().use { output ->
        val verified = copyVerifiedApk(input, output, bytes, sha256) { SystemClock.elapsedRealtime() < deadline }
        if (!verified) updateError("DOWNLOAD", "O download do APK não pôde ser verificado. Tente novamente.")
      }
    }
  } catch (error: CodedException) {
    throw error
  } catch (_: Exception) {
    // Network exceptions can include the private signed URL.
    updateError("DOWNLOAD", "Não foi possível baixar a atualização do EM. Confira a conexão e o espaço disponível.")
  } finally {
    connection.disconnect()
  }
}

@Suppress("DEPRECATION")
private fun verifyApk(context: Context, file: File, expectedBuild: Int) {
  val manager = context.packageManager
  val flags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
  val installed = manager.getPackageInfo(context.packageName, flags)
  val archive = manager.getPackageArchiveInfo(file.absolutePath, flags)
    ?: updateError("DOWNLOAD", "O arquivo baixado não é um APK válido.")
  val installedSigners = signers(installed)
  if (archive.packageName != context.packageName || buildCode(archive) != expectedBuild.toLong() ||
    buildCode(archive) <= buildCode(installed) || installedSigners.isEmpty() || signers(archive) != installedSigners) {
    updateError("DOWNLOAD", "O APK não corresponde ao pacote, à assinatura ou à versão da instalação atual do EM.")
  }
}

@Suppress("DEPRECATION")
private fun signers(info: PackageInfo): Set<Signature> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
  info.signingInfo?.apkContentsSigners.orEmpty().toSet()
} else {
  info.signatures.orEmpty().toSet()
}

@Suppress("DEPRECATION")
private fun installedBuild(context: Context): Long = buildCode(context.packageManager.getPackageInfo(context.packageName, 0))

@Suppress("DEPRECATION")
private fun buildCode(info: PackageInfo): Long = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
  info.longVersionCode
} else {
  info.versionCode.toLong()
}

private fun updateError(kind: String, message: String): Nothing = throw CodedException("ERR_EM_UPDATE_$kind", message, null)
