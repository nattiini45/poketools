import 'server-only';

import crypto from 'node:crypto';

/**
 * Pure Pokémon Showdown login assertion signing (docs/showdown/README.md, "Login assertion bridge").
 *
 * Signs `<challenge>,<userid>,<userType>,<unix seconds>,<serverHost>` with RSA-SHA256
 * (lowercase hex signature) matching PS's `server/users.ts` `validateToken` and
 * `server/verifier.ts` (`crypto.createVerify(Config.loginserverkeyalgo)`).
 */

export const SHOWDOWN_KEY_ALGO = 'RSA-SHA256' as const;
export const SHOWDOWN_CHALLENGE_HEX_LENGTH = 256;
export const SHOWDOWN_MAX_USERID_LENGTH = 18;

const HEX_CHALLENGE_RE = /^[0-9a-f]{256}$/;
const KEY_ID_RE = /^\d+$/;
const HAS_LETTER_RE = /[a-z]/;

/** Normalize a Pokémon Showdown display name to its canonical userid (PS `toID`). */
export function toShowdownId(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

export type ChallstrParseResult =
  | { ok: true; keyId: number; challenge: string }
  | { ok: false; reason: 'format' | 'keyid' | 'challenge' };

/**
 * Parse a PS `challstr` (`<keyid>|<256-hex-challenge>`).
 * Accepts `|`, `;`, or URL-encoded `%7C` / `%7c` as separators, matching upstream PS.
 */
export function parseChallstr(raw: string): ChallstrParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'format' };

  const normalized = trimmed.replace(/%7c/gi, '|');
  const sepIndex = normalized.includes('|') ? normalized.indexOf('|') : normalized.indexOf(';');
  if (sepIndex <= 0) return { ok: false, reason: 'format' };

  const keyIdPart = normalized.slice(0, sepIndex);
  const challengePart = normalized.slice(sepIndex + 1);

  if (!KEY_ID_RE.test(keyIdPart)) return { ok: false, reason: 'keyid' };
  const keyId = Number.parseInt(keyIdPart, 10);
  if (!Number.isSafeInteger(keyId) || keyId < 0) return { ok: false, reason: 'keyid' };

  if (challengePart.length !== SHOWDOWN_CHALLENGE_HEX_LENGTH || !HEX_CHALLENGE_RE.test(challengePart)) {
    return { ok: false, reason: 'challenge' };
  }

  return { ok: true, keyId, challenge: challengePart };
}

export type UserIdValidationResult =
  | { ok: true; userid: string }
  | { ok: false; code: 'showdown_name_missing' | 'showdown_name_invalid' };

/** Validate a player's `ps_username` against upstream PS userid rules. */
export function validateShowdownUsername(psUsername: string | null | undefined): UserIdValidationResult {
  const userid = toShowdownId(psUsername ?? '');
  if (!userid) return { ok: false, code: 'showdown_name_missing' };
  if (userid.length > SHOWDOWN_MAX_USERID_LENGTH || userid.startsWith('guest') || !HAS_LETTER_RE.test(userid)) {
    return { ok: false, code: 'showdown_name_invalid' };
  }
  return { ok: true, userid };
}

/** Convert env-escaped `\n` sequences in a PEM string back to real newlines. */
export function normalizePemKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.includes('-----BEGIN') && /^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
    const decoded = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8');
    if (decoded.trimStart().startsWith('-----BEGIN')) return decoded.replace(/\\n/g, '\n').trim();
  }
  return trimmed.replace(/\\n/g, '\n').trim();
}

export interface SignAssertionInput {
  challstr: string;
  psUsername: string | null | undefined;
  requestedUserid?: string;
  privateKeyPem: string;
  expectedKeyId: number;
  serverHost: string;
  /** Registered player userType (`2`). Never `3` (sysop). */
  userType?: 2;
  /** Override unix timestamp in seconds (deterministic tests). */
  nowSeconds?: number;
}

export type SignAssertionErrorCode =
  | 'showdown_challstr_invalid'
  | 'showdown_key_id_mismatch'
  | 'showdown_name_missing'
  | 'showdown_name_invalid'
  | 'showdown_name_mismatch';

export type SignAssertionResult =
  | { ok: true; assertion: string; userid: string }
  | { ok: false; code: SignAssertionErrorCode; status: 400 | 409; error: string };

/** Validate all inputs and produce a signed PS login assertion string `<data>;<hex-sig>`. */
export function signShowdownAssertion(input: SignAssertionInput): SignAssertionResult {
  const parsed = parseChallstr(input.challstr);
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'showdown_challstr_invalid',
      status: 400,
      error: 'The Showdown login challenge is invalid.',
    };
  }

  if (parsed.keyId !== input.expectedKeyId) {
    return {
      ok: false,
      code: 'showdown_key_id_mismatch',
      status: 400,
      error: 'The Showdown login challenge key does not match this server.',
    };
  }

  const nameCheck = validateShowdownUsername(input.psUsername);
  if (!nameCheck.ok) {
    return {
      ok: false,
      code: nameCheck.code,
      status: 409,
      error:
        nameCheck.code === 'showdown_name_missing'
          ? 'Set your Pokémon Showdown username in your PokéTools profile settings first.'
          : 'Your Pokémon Showdown username is not valid for login.',
    };
  }

  if (input.requestedUserid !== undefined && input.requestedUserid.trim() !== '') {
    const requested = toShowdownId(input.requestedUserid);
    if (requested !== nameCheck.userid) {
      return {
        ok: false,
        code: 'showdown_name_mismatch',
        status: 409,
        error: 'You can only sign in with your linked PokéTools Showdown username.',
      };
    }
  }

  const userType = input.userType ?? 2;
  const timestamp = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const data = `${parsed.challenge},${nameCheck.userid},${userType},${timestamp},${input.serverHost}`;

  const signer = crypto.createSign(SHOWDOWN_KEY_ALGO);
  signer.update(data);
  signer.end();
  const signature = signer.sign(normalizePemKey(input.privateKeyPem), 'hex').toLowerCase();

  return { ok: true, assertion: `${data};${signature}`, userid: nameCheck.userid };
}
