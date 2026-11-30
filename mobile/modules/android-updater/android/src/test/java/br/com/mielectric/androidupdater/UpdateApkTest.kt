package br.com.mielectric.androidupdater

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream

class UpdateApkTest {
  private val origin = "https://storage.example.com"
  private val digest = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  private val apk = "em-mi-electric-brasil-1.2.36-piloto.apk"
  private val url = "$origin/storage/v1/object/sign/rm-aplicativo-android/1.2.36/$digest/$apk?token=header.body.signature&download=$apk"

  @Test
  fun acceptsOnlyThePrivateSignedApkUrl() {
    assertNotNull(signedUpdateUrl(url, "$origin/", digest))
    assertNull(signedUpdateUrl(url.replace("https:", "http:"), origin, digest))
    assertNull(signedUpdateUrl(url.replace("storage.example.com", "storage.example.com.evil.invalid"), origin, digest))
    assertNull(signedUpdateUrl(url.replace("storage.example.com", "storage.example.com@evil.invalid"), origin, digest))
    assertNull(signedUpdateUrl(url.replace("/object/sign/", "/object/public/"), origin, digest))
    assertNull(signedUpdateUrl(url.replace(digest, "a".repeat(64)), origin, digest))
    assertNull(signedUpdateUrl("$url&token=second", origin, digest))
    assertNull(signedUpdateUrl("$url#location", origin, digest))
  }

  @Test
  fun requiresTheExactSizeAndDigestBeforeTheApkIsUsable() {
    val input = "abc".toByteArray()
    val output = ByteArrayOutputStream()
    assertTrue(copyVerifiedApk(input.inputStream(), output, 3, digest) { true })
    assertArrayEquals(input, output.toByteArray())

    assertFalse(copyVerifiedApk(input.inputStream(), ByteArrayOutputStream(), 2, digest) { true })
    assertFalse(copyVerifiedApk(input.inputStream(), ByteArrayOutputStream(), 4, digest) { true })
    assertFalse(copyVerifiedApk(input.inputStream(), ByteArrayOutputStream(), 3, "a".repeat(64)) { true })
    assertFalse(copyVerifiedApk(input.inputStream(), ByteArrayOutputStream(), 3, digest) { false })
  }
}
