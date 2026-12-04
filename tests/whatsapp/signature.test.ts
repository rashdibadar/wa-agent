import crypto from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { verifyMetaSignature } from '../../src/whatsapp/signature.js';

function signPayload(body: Buffer, secret: string): string {
  const digest = crypto.createHmac('sha256', secret).update(body).digest('hex');
  return `sha256=${digest}`;
}

describe('verifyMetaSignature', () => {
  const secret = 'test-meta-app-secret';

  it('returns true for a valid HMAC-SHA256 signature over a multi-byte UTF-8 payload', () => {
    const rawBody = Buffer.from(
      JSON.stringify({
        object: 'whatsapp_business_account',
        message: 'مرحبا 👋 Café & München — 東京',
      }),
      'utf8',
    );
    const header = signPayload(rawBody, secret);

    expect(verifyMetaSignature(rawBody, header, secret)).toBe(true);
  });

  it('returns true for valid uppercase hex digest after sha256=', () => {
    const rawBody = Buffer.from('{"hello":"world"}', 'utf8');
    const digest = crypto.createHmac('sha256', secret).update(rawBody).digest('hex').toUpperCase();

    expect(verifyMetaSignature(rawBody, `sha256=${digest}`, secret)).toBe(true);
  });

  it('returns false when the body has been tampered with', () => {
    const originalBody = Buffer.from('{"amount":100,"note":"café"}', 'utf8');
    const tamperedBody = Buffer.from('{"amount":999,"note":"café"}', 'utf8');
    const header = signPayload(originalBody, secret);

    expect(verifyMetaSignature(tamperedBody, header, secret)).toBe(false);
  });

  it('returns false when signed with a wrong secret', () => {
    const rawBody = Buffer.from('{"event":"message"}', 'utf8');
    const header = signPayload(rawBody, 'wrong-secret');

    expect(verifyMetaSignature(rawBody, header, secret)).toBe(false);
  });

  it('returns false when the sha256= prefix is missing', () => {
    const rawBody = Buffer.from('{"event":"message"}', 'utf8');
    const rawHex = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

    expect(verifyMetaSignature(rawBody, rawHex, secret)).toBe(false);
  });

  it('returns false when the signature header is undefined, malformed, or wrong length', () => {
    const rawBody = Buffer.from('{"event":"message"}', 'utf8');

    expect(verifyMetaSignature(rawBody, undefined, secret)).toBe(false);
    expect(verifyMetaSignature(rawBody, '', secret)).toBe(false);
    expect(verifyMetaSignature(rawBody, 'sha256=abcd', secret)).toBe(false);
    expect(verifyMetaSignature(rawBody, `sha256=${'z'.repeat(64)}`, secret)).toBe(false);
  });

  it('returns false when appSecret is empty', () => {
    const rawBody = Buffer.from('{"event":"message"}', 'utf8');
    const header = signPayload(rawBody, secret);

    expect(verifyMetaSignature(rawBody, header, '')).toBe(false);
  });
});
