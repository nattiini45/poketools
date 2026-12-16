import { defineDe } from '@/i18n/define';
import type en from './en';

export default defineDe<typeof en>()({
  showdown_not_configured: 'Die Pokémon-Showdown-Integration ist auf dieser Instanz nicht eingerichtet.',
  showdown_origin_forbidden: 'Diese Herkunft ist für Showdown-Anmeldebestätigungen nicht erlaubt.',
  showdown_challstr_invalid: 'Die Showdown-Anmelde-Challenge ist ungültig.',
  showdown_key_id_mismatch: 'Die Schlüssel-ID der Showdown-Challenge passt nicht zu diesem Server.',
  showdown_name_missing: 'Hinterlege zuerst deinen Pokémon-Showdown-Benutzernamen in deinen PokéTools-Profileinstellungen.',
  showdown_name_invalid: 'Dein Pokémon-Showdown-Benutzername ist für die Anmeldung nicht gültig.',
  showdown_name_mismatch: 'Du kannst dich nur mit deinem verknüpften PokéTools-Showdown-Benutzernamen anmelden.',
  showdown_name_collision: 'Dein Pokémon-Showdown-Benutzername kollidiert mit einem anderen aktiven Konto. Wende dich an einen Admin.',
  showdown_assertion_failed: 'Die Showdown-Anmeldebestätigung konnte nicht signiert werden.',
  showdown_unauthorized: 'Nicht autorisierte Showdown-Dienstanfrage.',
  showdown_webhook_signature: 'Ungültige Showdown-Webhook-Signatur.',
  showdown_webhook_stale: 'Der Zeitstempel des Showdown-Webhooks liegt außerhalb des erlaubten Zeitfensters.',
  showdown_webhook_payload_too_large: 'Das Showdown-Kampflog überschreitet die maximal zulässige Größe.',
  showdown_webhook_failed: 'Das Showdown-Kampfergebnis konnte nicht verarbeitet werden.',
  showdown_battle_webhook_invalid: 'Ungültige Showdown-Kampf-Webhook-Nutzlast.',
  showdown_battle_not_found: 'Showdown-Kampfeintrag nicht gefunden.',
  showdown_battle_invalid_state: 'Der Showdown-Kampf kann aus seinem aktuellen Status nicht überführt werden.',
  showdown_battle_assign_invalid: 'Ungültige Spielzuordnung für diesen Showdown-Kampf.',
  showdown_battle_in_progress: 'Dieser Showdown-Kampf wird noch erfasst. Versuch es später erneut.',
  showdown_battle_id_invalid: 'Ungültige Showdown-Kampf-ID.',
  showdown_replay_not_found: 'Für diesen Showdown-Kampf gibt es kein Replay.',
  showdown_replay_log_failed: 'Das Showdown-Kampflog konnte nicht geladen werden.',
  showdown_background_origin_forbidden: 'Diese Herkunft darf den Showdown-Hintergrund nicht laden.',
  showdown_background_failed: 'Der Showdown-Hintergrund konnte nicht geladen werden.',
});
