import { describe, expect, it } from 'vitest';
import { generateOpaqueToken, hashSecret, hashToken, verifySecret } from '../src/utils/password';

describe('Cryptographic Password & Session Token Utilities', () => {
  it('hashes secrets with unique per-record random salts', async () => {
    const h1 = await hashSecret('SecretPass#2026');
    const h2 = await hashSecret('SecretPass#2026');

    expect(h1).toMatch(/^scrypt\$16384\$8\$1\$[0-9a-f]+\$[0-9a-f]+$/);
    expect(h1).not.toEqual(h2);
    expect(await verifySecret('SecretPass#2026', h1)).toBe(true);
    expect(await verifySecret('SecretPass#2026', h2)).toBe(true);
    expect(await verifySecret('WrongPassword', h1)).toBe(false);
    expect(await verifySecret('SecretPass#2026', null)).toBe(false);
    expect(await verifySecret('SecretPass#2026', 'invalid-format')).toBe(false);
  });

  it('produces HMAC session token digests deterministically', () => {
    const token = generateOpaqueToken(32);
    expect(token).toHaveLength(64);
    const d1 = hashToken(token, 'pepper-test-secret-key');
    const d2 = hashToken(token, 'pepper-test-secret-key');
    const d3 = hashToken(token, 'other-pepper-secret-key');

    expect(d1).toBe(d2);
    expect(d1).not.toBe(d3);
    expect(d1).not.toBe(token);
  });
});

