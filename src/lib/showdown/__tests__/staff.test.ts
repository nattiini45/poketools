import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyBearerSecret, verifyShowdownWebhookSignature } from '../auth';
import { buildShowdownStaffList, type StaffCandidatePlayer } from '../staff';

describe('verifyBearerSecret', () => {
  it('accepts exact Bearer token and rejects missing, wrong, or malformed values', () => {
    expect(verifyBearerSecret('Bearer super-secret-token', 'super-secret-token')).toBe(true);
    expect(verifyBearerSecret('Bearer wrong-token', 'super-secret-token')).toBe(false);
    expect(verifyBearerSecret('Basic super-secret-token', 'super-secret-token')).toBe(false);
    expect(verifyBearerSecret('Bearer ', 'super-secret-token')).toBe(false);
    expect(verifyBearerSecret(null, 'super-secret-token')).toBe(false);
    expect(verifyBearerSecret('Bearer super-secret-token', null)).toBe(false);
  });
});

describe('verifyShowdownWebhookSignature', () => {
  const secret = 'webhook-test-secret';
  const rawBody = '{"v":1,"battleId":"battle-plc-1"}';
  const now = 1_760_000_000;

  function sign(ts: number, body = rawBody, key = secret): string {
    const hex = crypto.createHmac('sha256', key).update(`${ts}.${body}`, 'utf8').digest('hex');
    return `sha256=${hex}`;
  }

  it('verifies valid HMAC-SHA256 signature within skew window', () => {
    expect(
      verifyShowdownWebhookSignature({
        rawBody,
        timestampHeader: String(now - 30),
        signatureHeader: sign(now - 30),
        secret,
        nowSeconds: now,
      }),
    ).toEqual({ ok: true, timestamp: now - 30 });
  });

  it('rejects stale timestamps, tampered bodies, and bad signatures', () => {
    expect(
      verifyShowdownWebhookSignature({
        rawBody,
        timestampHeader: String(now - 601),
        signatureHeader: sign(now - 601),
        secret,
        nowSeconds: now,
      }),
    ).toEqual({ ok: false, code: 'showdown_webhook_stale' });

    expect(
      verifyShowdownWebhookSignature({
        rawBody: rawBody + ' ',
        timestampHeader: String(now),
        signatureHeader: sign(now),
        secret,
        nowSeconds: now,
      }),
    ).toEqual({ ok: false, code: 'showdown_webhook_signature' });

    expect(
      verifyShowdownWebhookSignature({
        rawBody,
        timestampHeader: String(now),
        signatureHeader: 'sha256=not-hex',
        secret,
        nowSeconds: now,
      }),
    ).toEqual({ ok: false, code: 'showdown_webhook_signature' });
  });
});

describe('buildShowdownStaffList', () => {
  const players: StaffCandidatePlayer[] = [
    { id: 'p-super', ps_username: 'Owner_Boss', is_admin: true, discord_id: '999', status: 'active' },
    { id: 'p-admin', ps_username: 'Site_Mod', is_admin: true, discord_id: '111', status: 'active' },
    { id: 'p-res', ps_username: 'League_Driver', is_admin: false, discord_id: '222', status: 'active' },
    { id: 'p-reg', ps_username: 'Normal_Player', is_admin: false, discord_id: '333', status: 'active' },
    { id: 'p-susp', ps_username: 'Suspended_Admin', is_admin: true, discord_id: '444', status: 'suspended' },
    { id: 'p-empty', ps_username: '', is_admin: true, discord_id: '555', status: 'active' },
  ];

  it('maps superadmin -> ~, site admin -> @, resource admin -> % and excludes non-staff / inactive / blank', () => {
    const res = buildShowdownStaffList(players, '999', new Set(['p-res']));
    expect(res.collidingUserids).toEqual([]);
    expect(res.staff).toEqual([
      { userid: 'leaguedriver', group: '%' },
      { userid: 'ownerboss', group: '~' },
      { userid: 'sitemod', group: '@' },
    ]);
  });

  it('skips any userid claimed by two distinct active players', () => {
    const withCollision: StaffCandidatePlayer[] = [
      ...players,
      { id: 'p-dupe', ps_username: 'site mod', is_admin: false, discord_id: '666', status: 'active' },
    ];
    const res = buildShowdownStaffList(withCollision, '999', new Set(['p-res']));
    expect(res.collidingUserids).toEqual(['sitemod']);
    expect(res.staff).toEqual([
      { userid: 'leaguedriver', group: '%' },
      { userid: 'ownerboss', group: '~' },
    ]);
  });
});
