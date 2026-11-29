package br.com.mielectric.operator.kdf;

import static org.junit.Assert.assertEquals;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import org.junit.Test;

public class OperatorKdfTest {
  // Earlier releases feed the salt as UTF-8 hex text.
  private static final byte[] SALT =
      "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
          .getBytes(StandardCharsets.UTF_8);

  @Test
  public void matchesThePreviousVerifierForAscii() throws GeneralSecurityException {
    assertVerifier("verificador-de-teste",
        "6cc28ea5307a5e090eea7e217ec04cb452acdb777ac072c26397f407147a5972");
  }

  @Test
  public void preservesUtf8BytesIncludingCombiningMarks() throws GeneralSecurityException {
    assertVerifier("a\u00e7\u00e3o \ud83d\udd11 e\u0301\0",
        "a0260d16ee2c91b62f6df6d075f2032c01cae00a2de4d10841fe1f6f38b617d4");
  }

  @Test
  public void preservesTheLegacyHashForAnEmptyPassword() throws GeneralSecurityException {
    assertVerifier("", "3b666fb410353d1ede6d808b5397efa04ad593cda26e43f0b650d086e10d4d27");
  }

  private static void assertVerifier(String password, String expected) throws GeneralSecurityException {
    assertEquals(expected, OperatorKdf.derive(password.getBytes(StandardCharsets.UTF_8), SALT));
  }
}
