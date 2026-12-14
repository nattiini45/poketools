/**
 * Error catalog `errors/showdown`: self-hosted Pokémon Showdown login assertion,
 * sync, and battle-result webhook endpoints.
 */
export default {
  showdown_not_configured: 'Pokémon Showdown integration is not configured on this deployment.',
  showdown_origin_forbidden: 'Origin is not allowed for Showdown login assertions.',
  showdown_challstr_invalid: 'The Showdown login challenge is invalid.',
  showdown_key_id_mismatch: 'The Showdown login challenge key does not match this server.',
  showdown_name_missing: 'Set your Pokémon Showdown username in your PokéTools profile settings first.',
  showdown_name_invalid: 'Your Pokémon Showdown username is not valid for login.',
  showdown_name_mismatch: 'You can only sign in with your linked PokéTools Showdown username.',
  showdown_name_collision: 'Your Pokémon Showdown username conflicts with another active account. Contact an admin.',
  showdown_assertion_failed: 'Failed to sign Showdown login assertion',
  showdown_unauthorized: 'Unauthorized Showdown service request.',
  showdown_webhook_signature: 'Invalid Showdown webhook signature.',
  showdown_webhook_stale: 'Showdown webhook timestamp is outside the allowed window.',
  showdown_webhook_payload_too_large: 'Showdown battle log exceeds the maximum allowed size.',
  showdown_webhook_failed: 'Failed to process Showdown battle result',
  showdown_battle_webhook_invalid: 'Invalid Showdown battle webhook payload.',
  showdown_battle_not_found: 'Showdown battle record not found.',
  showdown_battle_invalid_state: 'Showdown battle cannot transition from its current state.',
  showdown_battle_assign_invalid: 'Invalid match assignment for this Showdown battle.',
  showdown_battle_in_progress: 'This Showdown battle is still being recorded. Retry later.',
  showdown_battle_id_invalid: 'Invalid Showdown battle id.',
  showdown_replay_not_found: 'No replay of this Showdown battle is available.',
  showdown_replay_log_failed: 'Failed to load the Showdown battle log',
} as const;
