/** Background chooser on /dashboard/settings (docs/backgrounds.md). */
export default {
  title: 'Background',
  intro: 'Your background shows in Showdown and at the top of your profile, where visitors see it.',
  defaultNote: 'You are on the default. Save a choice to keep it.',
  staleRead: 'Your saved background could not be loaded, so the default is shown. Saving replaces it.',
  kind: {
    legend: 'Background',
    options: {
      off: { label: 'Off', help: 'The plain cream ground.' },
      native: { label: 'Showdown art', help: 'One of Showdown’s own backgrounds, with the artist’s credit. Shows in Showdown only.' },
      halftone: { label: 'Halftone', help: 'Your Pokémon as a halftone print.' },
      pattern: { label: 'Signature pattern', help: 'A quiet pattern of all your signature Pokémon.' },
    },
  },
  native: {
    legend: 'Artwork',
    options: {
      horizon: 'Horizon',
      ocean: 'Ocean',
      shaymin: 'Shaymin',
      charizards: 'Charizards',
    },
  },
  source: {
    legend: 'Pokémon',
    signatures: 'My signatures',
    pick: 'Pick freely',
    noSignatures: 'You have no signature Pokémon yet. Pick Pokémon instead, or earn signatures by playing.',
  },
  count: {
    legend: 'How many',
  },
  picker: {
    label: 'Pokémon ({count} of {max})',
    placeholder: 'Add a Pokémon…',
    remove: 'Remove {name}',
    show: 'Show Pokémon',
    searching: 'Searching…',
    failed: 'The search failed. Try again.',
    empty: 'No Pokémon match “{query}”.',
    results: { one: '{count} Pokémon', other: '{count} Pokémon' },
    limit: 'Limit reached',
    noArt: 'Art coming soon',
    needOne: 'Pick at least one Pokémon.',
  },
  arrangement: {
    legend: 'Arrangement',
    options: {
      single: { label: 'Single Pokémon', help: 'Your first Pokémon, large.' },
      poster: { label: 'A · Team poster', help: 'The lead in front, the team behind it.' },
      cards: { label: 'B · Slanted cards', help: 'Each Pokémon on its own slanted card.' },
      peek: { label: 'C · Edge peeks', help: 'Big crops peeking in from the edges.' },
    },
  },
  effects: {
    legend: 'Effects',
    help: 'Combine them freely, or switch all of them off.',
    options: {
      rays: 'Rays',
      focus: 'Focus lines',
      rings: 'Rings',
      offset: 'Offset print',
    },
  },
  pattern: {
    count: {
      zero: 'No signature Pokémon yet: the plain ground shows until you earn one.',
      one: 'Shows your {count} signature Pokémon.',
      other: 'Shows all {count} of your signature Pokémon.',
    },
  },
  preview: {
    label: 'Preview',
    desktop: 'Your profile on a computer',
    phone: 'On a phone',
    off: 'No background',
    native: 'Showdown’s art shows in Showdown only.',
    missingArt: 'Art coming soon for {names}. They show once it lands; the rest show now.',
    empty: 'Nothing to show yet.',
  },
  save: 'Save background',
  saved: 'Background saved.',
  saveFailed: 'The background could not be saved. Try again.',
} as const;
