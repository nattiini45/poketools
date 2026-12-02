import { defineDe } from '@/i18n/define';
import type en from './en';

export default defineDe<typeof en>()({
  title: 'Showdown',
  heading: 'Pokémon Showdown',
  subtitle: 'Kämpfe mit deinem verknüpften Konto auf dem PokéTools-Showdown-Server.',
  linkedAs: 'Angemeldet als {username}',
  openInNewTab: 'In neuem Tab öffnen',
  sourceLink: 'Quellcode',
  iframeTitle: 'Pokémon-Showdown-Client',
  missingUsernameTitle: 'Showdown-Benutzernamen verknüpfen',
  missingUsernameBody:
    'Hinterlege deinen Pokémon-Showdown-Benutzernamen in den Profileinstellungen, damit du dich automatisch anmelden kannst.',
  missingUsernameAction: 'Einstellungen öffnen',
});
