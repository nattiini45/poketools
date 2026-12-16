import { defineDe } from '@/i18n/define';
import type en from './en';

export default defineDe<typeof en>()({
  title: 'Hintergrund',
  intro: 'Dein Hintergrund erscheint in Showdown und oben auf deinem Profil, wo Besucher ihn sehen.',
  defaultNote: 'Du nutzt den Standard. Speichere eine Auswahl, um sie zu behalten.',
  staleRead: 'Dein gespeicherter Hintergrund konnte nicht geladen werden, deshalb siehst du den Standard. Speichern ersetzt ihn.',
  kind: {
    legend: 'Hintergrund',
    options: {
      off: { label: 'Aus', help: 'Der schlichte Cremegrund.' },
      native: { label: 'Showdown-Art', help: 'Einer von Showdowns eigenen Hintergründen, mit Nennung der Künstler. Nur in Showdown sichtbar.' },
      halftone: { label: 'Halbton', help: 'Deine Pokémon als Rasterdruck.' },
      pattern: { label: 'Signatur-Muster', help: 'Ein ruhiges Muster aus all deinen Signatur-Pokémon.' },
    },
  },
  native: {
    legend: 'Motiv',
    options: {
      horizon: 'Horizon',
      ocean: 'Ocean',
      shaymin: 'Shaymin',
      charizards: 'Charizards',
    },
  },
  source: {
    legend: 'Pokémon',
    signatures: 'Meine Signaturen',
    pick: 'Frei wählen',
    noSignatures: 'Du hast noch keine Signatur-Pokémon. Wähle Pokémon frei oder verdiene dir Signaturen im Spiel.',
  },
  count: {
    legend: 'Wie viele',
  },
  picker: {
    label: 'Pokémon ({count} von {max})',
    placeholder: 'Pokémon hinzufügen …',
    remove: '{name} entfernen',
    show: 'Pokémon anzeigen',
    searching: 'Suche läuft …',
    failed: 'Die Suche ist fehlgeschlagen. Versuch es noch mal.',
    empty: 'Kein Pokémon passt zu „{query}“.',
    results: { one: '{count} Pokémon', other: '{count} Pokémon' },
    limit: 'Limit erreicht',
    noArt: 'Bild folgt bald',
    needOne: 'Wähle mindestens ein Pokémon.',
  },
  arrangement: {
    legend: 'Anordnung',
    options: {
      single: { label: 'Einzelnes Pokémon', help: 'Dein erstes Pokémon, groß.' },
      poster: { label: 'A · Team-Poster', help: 'Vorne die Spitze, dahinter das Team.' },
      cards: { label: 'B · Schräge Karten', help: 'Jedes Pokémon auf seiner eigenen schrägen Karte.' },
      peek: { label: 'C · Vom Rand', help: 'Große Ausschnitte, die vom Rand hereinschauen.' },
    },
  },
  effects: {
    legend: 'Effekte',
    help: 'Kombiniere sie frei oder schalte alle aus.',
    options: {
      rays: 'Strahlen',
      focus: 'Fokuslinien',
      rings: 'Ringe',
      offset: 'Versatzdruck',
    },
  },
  pattern: {
    count: {
      zero: 'Noch keine Signatur-Pokémon: Bis du eines verdienst, bleibt der schlichte Grund.',
      one: 'Zeigt dein {count} Signatur-Pokémon.',
      other: 'Zeigt alle {count} deiner Signatur-Pokémon.',
    },
  },
  preview: {
    label: 'Vorschau',
    desktop: 'Dein Profil am Computer',
    phone: 'Am Handy',
    off: 'Kein Hintergrund',
    native: 'Showdowns Art erscheint nur in Showdown.',
    missingArt: 'Bild folgt bald für {names}. Sie erscheinen, sobald es da ist; die übrigen siehst du schon jetzt.',
    empty: 'Noch nichts zu zeigen.',
  },
  save: 'Hintergrund speichern',
  saved: 'Hintergrund gespeichert.',
  saveFailed: 'Der Hintergrund konnte nicht gespeichert werden. Versuch es noch mal.',
});
