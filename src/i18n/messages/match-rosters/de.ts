import { defineDe } from '@/i18n/define';
import type en from './en';

export default defineDe<typeof en>()({
  title: 'Kader vergleichen',
  intro: 'Die aktuellen Liga-Kader beider Trainer, im heutigen Entwicklungsstand.',
  show: 'Kader anzeigen',
  hide: 'Kader ausblenden',
  team: 'Kader von {name}',
  stabHits: 'Sehr effektive STAB-Treffer von {name}',
});
