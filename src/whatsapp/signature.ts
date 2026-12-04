import crypto from 'node:crypto';

const SIGNATURE_PREFIX = 'sha256=';
const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;

/**
 * Verifies the Meta `X-Hub-Signature-256` HMAC-SHA256 header against the raw request body
 * using constant-time comparison (`crypto.timingSafeEqual`).
 */
export function verifyMetaSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!appSecret || !signatureHeader) {
    return false;
  }

  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }

  const providedHex = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (!HEX_SHA256_REGEX.test(providedHex)) {
    return false;
  }

  const expectedDigest = crypto
    .createHmac('sha256', appSecret)
    .update(rawBody)
    .digest();
  const providedDigest = Buffer.from(providedHex, 'hex');

  if (providedDigest.length !== expectedDigest.length) {
    return false;
  }

  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}
