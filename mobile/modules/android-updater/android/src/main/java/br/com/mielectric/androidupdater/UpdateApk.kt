package br.com.mielectric.androidupdater

import java.io.InputStream
import java.io.OutputStream
import java.net.URI
import java.net.URL
import java.security.MessageDigest

internal const val MAX_UPDATE_BYTES = 50 * 1024 * 1024
private val digestPattern = Regex("[0-9a-f]{64}")
private val versionPattern = Regex("[0-9]+\\.[0-9]+\\.[0-9]+")
private val tokenPattern = Regex("[A-Za-z0-9._-]+")

internal fun signedUpdateUrl(location: String, storageOrigin: String, sha256: String): URL? {
  val origin = runCatching { URI(storageOrigin) }.getOrNull() ?: return null
  val url = runCatching { URI(location) }.getOrNull() ?: return null
  if (origin.scheme != "https" || origin.host.isNullOrEmpty() || origin.userInfo != null ||
    origin.rawPath !in listOf("", "/") || origin.rawQuery != null || origin.rawFragment != null ||
    url.scheme != "https" || !origin.host.equals(url.host, ignoreCase = true) || url.port != origin.port ||
    url.userInfo != null || url.rawFragment != null || !digestPattern.matches(sha256)) return null

  val prefix = "/storage/v1/object/sign/rm-aplicativo-android/"
  if (!url.rawPath.startsWith(prefix)) return null
  val key = url.rawPath.removePrefix(prefix).split("/")
  if (key.size != 3 || !versionPattern.matches(key[0]) || key[1] != sha256) return null

  val filename = "em-mi-electric-brasil-${key[0]}-piloto.apk"
  if (key[2] != filename) return null
  val query = url.rawQuery?.split('&') ?: return null
  val token = query.singleOrNull { it.startsWith("token=") }?.removePrefix("token=")
  if (query.size != 2 || "download=$filename" !in query || token == null || !tokenPattern.matches(token)) return null
  return url.toURL()
}

internal fun copyVerifiedApk(
  input: InputStream,
  output: OutputStream,
  bytes: Int,
  sha256: String,
  continueDownload: () -> Boolean,
): Boolean {
  if (bytes !in 1..MAX_UPDATE_BYTES || !digestPattern.matches(sha256)) return false

  val digest = MessageDigest.getInstance("SHA-256")
  val buffer = ByteArray(64 * 1024)
  var copied = 0
  while (continueDownload()) {
    val read = input.read(buffer)
    if (read == -1) {
      val actual = digest.digest().joinToString("") { "%02x".format(it) }
      return copied == bytes && actual == sha256
    }
    copied += read
    if (copied > bytes) return false
    digest.update(buffer, 0, read)
    output.write(buffer, 0, read)
  }
  return false
}
