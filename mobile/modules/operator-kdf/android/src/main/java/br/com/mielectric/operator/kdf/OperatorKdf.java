package br.com.mielectric.operator.kdf;

import java.security.GeneralSecurityException;
import java.util.Arrays;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

final class OperatorKdf {
  private static final String ALGORITHM = "HmacSHA256";
  private static final int ITERATIONS = 210_000;
  private static final byte[] FIRST_BLOCK = {0, 0, 0, 1};
  private static final String HEX = "0123456789abcdef";

  private OperatorKdf() {}

  static String derive(byte[] password, byte[] salt) throws GeneralSecurityException {
    // HMAC zero-pads both keys identically. SecretKeySpec rejects a zero-length key.
    byte[] key = password.length == 0 ? new byte[1] : password;
    Mac mac = Mac.getInstance(ALGORITHM);
    mac.init(new SecretKeySpec(key, ALGORITHM));

    // PBKDF2 needs one block for the existing 32-byte verifier.
    mac.update(salt);
    byte[] block = mac.doFinal(FIRST_BLOCK);
    byte[] verifier = block.clone();
    try {
      for (int round = 1; round < ITERATIONS; round++) {
        mac.update(block);
        mac.doFinal(block, 0);
        for (int offset = 0; offset < verifier.length; offset++) {
          verifier[offset] ^= block[offset];
        }
      }

      StringBuilder encoded = new StringBuilder(verifier.length * 2);
      for (byte value : verifier) {
        encoded.append(HEX.charAt((value & 0xff) >>> 4)).append(HEX.charAt(value & 0x0f));
      }
      return encoded.toString();
    } finally {
      Arrays.fill(block, (byte) 0);
      Arrays.fill(verifier, (byte) 0);
    }
  }
}
