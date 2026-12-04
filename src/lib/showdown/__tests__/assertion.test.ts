import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  normalizePemKey,
  parseChallstr,
  SHOWDOWN_KEY_ALGO,
  signShowdownAssertion,
  toShowdownId,
  validateShowdownUsername,
} from '../assertion';

/**
 * Port of Pokémon Showdown's `validateToken` (server/users.ts:642-715 at upstream
 * baseline 362d3972f02ecc7a1cf69de7d4415e37754202df) + `server/verifier.ts`
 * `crypto.createVerify('RSA-SHA256')`. Used as an independent fixture verifier
 * so any drift in field order, separator, or signature encoding fails tests.
 */
function psValidateToken(
  token: string,
  expectedChallenge: string,
  expectedUserid: string,
  publicKeyPem: string,
  legalHosts: string[],
  nowSeconds: number,
  tokenExpirySeconds = 600,
): { ok: true; userType: string; signedDate: number; signedHostname: string } | { ok: false; reason: string } {
  const splitPos = token.indexOf(';');
  if (splitPos < 0) return { ok: false, reason: 'no_semicolon' };
  const data = token.slice(0, splitPos);
  const sig = token.slice(splitPos + 1);

  const verifier = crypto.createVerify(SHOWDOWN_KEY_ALGO);
  verifier.update(data);
  verifier.end();
  if (!verifier.verify(publicKeyPem, sig, 'hex')) {
    return { ok: false, reason: 'bad_signature' };
  }

  const parts = data.split(',');
  if (parts.length !== 5) return { ok: false, reason: 'bad_parts' };
  const [signedChallenge, signedUserid, userType, signedDateRaw, signedHostname] = parts;

  if (signedChallenge !== expectedChallenge) return { ok: false, reason: 'challenge_mismatch' };
  if (signedUserid !== expectedUserid) return { ok: false, reason: 'userid_mismatch' };

  const signedDate = Number.parseInt(signedDateRaw, 10);
  if (!Number.isFinite(signedDate) || Math.abs(nowSeconds - signedDate) > tokenExpirySeconds) {
    return { ok: false, reason: 'expired' };
  }

  if (!legalHosts.includes(signedHostname)) {
    return { ok: false, reason: 'illegal_host' };
  }

  return { ok: true, userType, signedDate, signedHostname };
}

const VALID_CHALLENGE = 'a'.repeat(128) + '0123456789abcdef'.repeat(8);
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

describe('toShowdownId', () => {
  it('lowercases and strips non-alphanumeric characters matching PS toID', () => {
    expect(toShowdownId('Ash_Ketchum-99!')).toBe('ashketchum99');
    expect(toShowdownId('  Dr. Oak ')).toBe('droak');
    expect(toShowdownId('---')).toBe('');
  });
});

describe('parseChallstr', () => {
  it('accepts |, ;, and URL-encoded %7C separators', () => {
    for (const sep of ['|', ';', '%7C', '%7c']) {
      const parsed = parseChallstr(`101${sep}${VALID_CHALLENGE}`);
      expect(parsed).toEqual({ ok: true, keyId: 101, challenge: VALID_CHALLENGE });
    }
  });

  it('rejects malformed challstr values', () => {
    expect(parseChallstr('')).toEqual({ ok: false, reason: 'format' });
    expect(parseChallstr(VALID_CHALLENGE)).toEqual({ ok: false, reason: 'format' });
    expect(parseChallstr(`abc|${VALID_CHALLENGE}`)).toEqual({ ok: false, reason: 'keyid' });
    expect(parseChallstr(`-1|${VALID_CHALLENGE}`)).toEqual({ ok: false, reason: 'keyid' });
    expect(parseChallstr(`101|${'a'.repeat(255)}`)).toEqual({ ok: false, reason: 'challenge' });
    expect(parseChallstr(`101|${'A'.repeat(256)}`)).toEqual({ ok: false, reason: 'challenge' });
    expect(parseChallstr(`101|${'g'.repeat(256)}`)).toEqual({ ok: false, reason: 'challenge' });
  });
});

describe('validateShowdownUsername', () => {
  it('accepts normal PS usernames', () => {
    expect(validateShowdownUsername('Red_Trainer 01')).toEqual({ ok: true, userid: 'redtrainer01' });
  });

  it('rejects missing, oversized, guest-prefixed, and letterless names', () => {
    expect(validateShowdownUsername('')).toEqual({ ok: false, code: 'showdown_name_missing' });
    expect(validateShowdownUsername('   ')).toEqual({ ok: false, code: 'showdown_name_missing' });
    expect(validateShowdownUsername('a'.repeat(19))).toEqual({ ok: false, code: 'showdown_name_invalid' });
    expect(validateShowdownUsername('Guest 12345')).toEqual({ ok: false, code: 'showdown_name_invalid' });
    expect(validateShowdownUsername('123456')).toEqual({ ok: false, code: 'showdown_name_invalid' });
  });
});

describe('signShowdownAssertion', () => {
  const nowSeconds = 1_750_000_000;

  it('produces an assertion verified by the ported PS validateToken fixture', () => {
    const res = signShowdownAssertion({
      challstr: `101|${VALID_CHALLENGE}`,
      psUsername: 'Red_Champion',
      privateKeyPem: privateKey.replace(/\n/g, '\\n'),
      expectedKeyId: 101,
      serverHost: 'showdown.plc-toolkit.com',
      nowSeconds,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.userid).toBe('redchampion');
    const verified = psValidateToken(
      res.assertion,
      VALID_CHALLENGE,
      'redchampion',
      publicKey,
      ['showdown.plc-toolkit.com'],
      nowSeconds + 30,
    );
    expect(verified).toEqual({
      ok: true,
      userType: '2',
      signedDate: nowSeconds,
      signedHostname: 'showdown.plc-toolkit.com',
    });
  });

  it('accepts matching requestedUserid regardless of casing/punctuation and rejects mismatch', () => {
    const okRes = signShowdownAssertion({
      challstr: `101;${VALID_CHALLENGE}`,
      psUsername: 'Cynthia_Sinnoh',
      requestedUserid: 'cynthiasinnoh',
      privateKeyPem: privateKey,
      expectedKeyId: 101,
      serverHost: 'showdown.plc-toolkit.com',
      nowSeconds,
    });
    expect(okRes.ok).toBe(true);

    const badRes = signShowdownAssertion({
      challstr: `101|${VALID_CHALLENGE}`,
      psUsername: 'Cynthia_Sinnoh',
      requestedUserid: 'someoneelse',
      privateKeyPem: privateKey,
      expectedKeyId: 101,
      serverHost: 'showdown.plc-toolkit.com',
      nowSeconds,
    });
    expect(badRes).toMatchObject({ ok: false, code: 'showdown_name_mismatch', status: 409 });
  });

  it('refuses foreign key id, invalid challstr, missing/invalid psUsername', () => {
    expect(
      signShowdownAssertion({
        challstr: `4|${VALID_CHALLENGE}`,
        psUsername: 'Red',
        privateKeyPem: privateKey,
        expectedKeyId: 101,
        serverHost: 'showdown.plc-toolkit.com',
        nowSeconds,
      }),
    ).toMatchObject({ ok: false, code: 'showdown_key_id_mismatch', status: 400 });

    expect(
      signShowdownAssertion({
        challstr: 'bad',
        psUsername: 'Red',
        privateKeyPem: privateKey,
        expectedKeyId: 101,
        serverHost: 'showdown.plc-toolkit.com',
        nowSeconds,
      }),
    ).toMatchObject({ ok: false, code: 'showdown_challstr_invalid', status: 400 });

    expect(
      signShowdownAssertion({
        challstr: `101|${VALID_CHALLENGE}`,
        psUsername: '',
        privateKeyPem: privateKey,
        expectedKeyId: 101,
        serverHost: 'showdown.plc-toolkit.com',
        nowSeconds,
      }),
    ).toMatchObject({ ok: false, code: 'showdown_name_missing', status: 409 });

    expect(
      signShowdownAssertion({
        challstr: `101|${VALID_CHALLENGE}`,
        psUsername: 'Guest 42',
        privateKeyPem: privateKey,
        expectedKeyId: 101,
        serverHost: 'showdown.plc-toolkit.com',
        nowSeconds,
      }),
    ).toMatchObject({ ok: false, code: 'showdown_name_invalid', status: 409 });
  });

  it('fails ported PS validateToken on illegal host, expiry, or tampered signature', () => {
    const res = signShowdownAssertion({
      challstr: `101%7C${VALID_CHALLENGE}`,
      psUsername: 'Blue',
      privateKeyPem: privateKey,
      expectedKeyId: 101,
      serverHost: 'showdown.plc-toolkit.com',
      nowSeconds,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(
      psValidateToken(res.assertion, VALID_CHALLENGE, 'blue', publicKey, ['other.example.com'], nowSeconds),
    ).toEqual({ ok: false, reason: 'illegal_host' });

    expect(
      psValidateToken(
        res.assertion,
        VALID_CHALLENGE,
        'blue',
        publicKey,
        ['showdown.plc-toolkit.com'],
        nowSeconds + 601,
      ),
    ).toEqual({ ok: false, reason: 'expired' });

    const tampered = res.assertion.slice(0, -1) + (res.assertion.endsWith('0') ? '1' : '0');
    expect(
      psValidateToken(tampered, VALID_CHALLENGE, 'blue', publicKey, ['showdown.plc-toolkit.com'], nowSeconds),
    ).toEqual({ ok: false, reason: 'bad_signature' });
  });
});

describe('normalizePemKey', () => {
  it('keeps a PEM and expands escaped newlines', () => {
    expect(normalizePemKey(`  ${privateKey.trim().replace(/\n/g, '\\n')}  `)).toBe(privateKey.trim());
  });

  it('decodes a base64-encoded PEM', () => {
    const encoded = Buffer.from(privateKey, 'utf8').toString('base64');
    expect(normalizePemKey(`${encoded}\n`)).toBe(privateKey.trim());
    expect(() => crypto.createPrivateKey(normalizePemKey(encoded))).not.toThrow();
  });

  it('leaves base64 text that is not a PEM unchanged', () => {
    const notPem = Buffer.from('not a key', 'utf8').toString('base64');
    expect(normalizePemKey(notPem)).toBe(notPem);
  });
});
