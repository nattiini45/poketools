import { describe, expect, it, vi } from 'vitest';
import { parseReplayLog } from '../replay';

const field = [
  '|switch|p1a: Spark|Toxtricity-Low-Key|100/100',
  '|switch|p2a: Mud|Clodsire|100/100',
  '|turn|17',
];
const spikes = [
  '|move|p1a: Spark|Toxic Spikes|p2a: Mud',
  '|-sidestart|p2: Quartz|move: Toxic Spikes',
];
const pivot = '|switch|p1a: Ice|Arctovish|100/100';
const entry = '|switch|p2a: Shell|Lapras|100/100';
const hit = [
  '|move|p1a: Ice|Psychic Fangs|p2a: Shell',
  '|-damage|p2a: Shell|6/100',
];

function credit(events: string[], species = 'Toxtricity-Low-Key') {
  const { players } = parseReplayLog([...field, ...events, '|faint|p2a: Shell', '|win|Amber'].join('\n'));
  expect(players[1].pokemon.find(p => p.pokemon_name === 'Lapras')?.was_koed).toBe(true);
  expect(players[0].pokemon.filter(p => p.kos_dealt).map(p => [p.pokemon_name, p.kos_dealt])).toEqual([[species, 1]]);
}

describe('replay KO provenance', () => {
  it.each(['psn', 'tox'])('retains untagged switch-in %s through other damage and hazard removal', status => {
    credit([...spikes, pivot, '|move|p2a: Mud|Chilling Water|p1a: Ice', '|turn|27', entry,
      `|-status|p2a: Shell|${status}`, '|-damage|p2a: Shell|76/100 psn|[from] Stealth Rock',
      ...hit, '|-sideend|p2: Quartz|move: Toxic Spikes', '|turn|29', '|-damage|p2a: Shell|0 fnt|[from] psn']);
  });

  it('uses the Toxic Debris holder, not its attacker', () => {
    credit(['|move|p2a: Mud|Earthquake|p1a: Spark', '|-activate|p1a: Spark|ability: Toxic Debris',
      spikes[1], pivot, entry, '|-status|p2a: Shell|psn', ...hit, '|-damage|p2a: Shell|0 fnt|[from] psn']);
  });

  it('does not steal a later move status even when spikes remain', () => {
    credit([...spikes, entry, pivot, '|move|p1a: Ice|Toxic|p2a: Shell', '|-status|p2a: Shell|tox',
      '|-damage|p2a: Shell|0 fnt|[from] psn'], 'Arctovish');
  });

  it.each(['Stealth Rock', 'Spikes', 'G-Max Steelsurge', 'G-Max Wildfire', 'G-Max Cannonade',
    'G-Max Vine Lash', 'G-Max Volcalith'])('remembers the %s setter', effect => {
    credit([`|move|p1a: Spark|${effect}|p2a: Mud`, `|-sidestart|p2: Quartz|move: ${effect}`,
      pivot, entry, `|-damage|p2a: Shell|0 fnt|[from] ${effect}`]);
  });

  it('moves hazards with Court Change and drops them on removal', () => {
    credit([...spikes, '|move|p2a: Mud|Court Change|p2a: Mud', '|-swapsideconditions',
      '|-sideend|p1: Amber|move: Toxic Spikes', pivot, entry, '|-status|p2a: Shell|psn',
      ...hit, '|-damage|p2a: Shell|0 fnt|[from] psn'], 'Arctovish');
  });

  it.each(['item: Rocky Helmet', 'ability: Rough Skin', 'ability: Iron Barbs', 'ability: Aftermath'])(
    'credits the named %s holder, not the prior damager', from => {
      credit([entry, '|switch|p1b: Ice|Arctovish|100/100', ...hit, '|move|p2a: Shell|Body Slam|p1a: Spark',
        `|-damage|p2a: Shell|0 fnt|[from] ${from}|[of] p1a: Spark`]);
    });

  it('retains the Perish Body holder through a later attack', () => {
    credit([entry, '|move|p2a: Shell|Body Slam|p1a: Spark', '|-ability|p1a: Spark|Perish Body',
      pivot, ...hit, '|-start|p2a: Shell|perish3', '|-start|p2a: Shell|perish0']);
  });

  it.each(['Future Sight', 'Doom Desire'])('binds %s to the original caster and target slot', move => {
    credit([`|move|p1a: Spark|${move}|p2a: Mud`, `|-start|p1a: Spark|move: ${move}`, pivot, entry,
      ...hit, `|-end|p2a: Shell|move: ${move}`, '|-damage|p2a: Shell|0 fnt']);
  });

  it('keeps the Perish Song user through damage and repeated countdown messages', () => {
    credit([entry, '|move|p1a: Spark|Perish Song|p1a: Spark', '|-start|p2a: Shell|perish3|[silent]',
      pivot, ...hit, '|-start|p2a: Shell|perish3', '|-start|p2a: Shell|perish0']);
  });

  it.each(['Leech Seed', 'Salt Cure', 'Nightmare', 'Curse', 'Fire Spin'])('tracks %s across a pivot', move => {
    const from = move === 'Fire Spin' ? 'move: Fire Spin' : move;
    const of = move === 'Leech Seed' ? '|[of] p1a: Ice' : '';
    const start = move === 'Fire Spin' ? '|-activate|p2a: Shell|move: Fire Spin|[of] p1a: Spark'
      : `|-start|p2a: Shell|${move === 'Leech Seed' ? 'move: ' : ''}${move}`;
    credit([entry, `|move|p1a: Spark|${move}|p2a: Shell`, start,
      pivot, ...hit, `|-damage|p2a: Shell|0 fnt|[from] ${from}${of}`]);
  });

  it.each([
    ['Curse', '|move|p2a: Shell|Curse|p1a: Ice', '|-start|p1a: Ice|Curse|[of] p2a: Shell', '|-damage|p2a: Shell|0 fnt'],
    ['Explosion', '|move|p2a: Shell|Explosion|p1a: Ice'],
    ['Struggle', '|move|p2a: Shell|Struggle|p1a: Ice', '|-damage|p2a: Shell|0 fnt|[from] recoil'],
    ['Recoil', '|move|p2a: Shell|Double-Edge|p1a: Ice', '|-damage|p2a: Shell|0 fnt|[from] Recoil'],
    ['Life Orb', '|move|p2a: Shell|Surf|p1a: Ice', '|-damage|p2a: Shell|0 fnt|[from] item: Life Orb'],
    ['confusion', '|-activate|p2a: Shell|confusion', '|-damage|p2a: Shell|0 fnt|[from] confusion'],
    ['Solar Power', '|-damage|p2a: Shell|0 fnt|[from] ability: Solar Power|[of] p2a: Shell'],
    ['Flame Orb', '|-status|p2a: Shell|brn|[from] item: Flame Orb', '|-damage|p2a: Shell|0 fnt|[from] brn'],
    ['Toxic Orb', '|-status|p2a: Shell|tox|[from] item: Toxic Orb', '|-damage|p2a: Shell|0 fnt|[from] psn'],
  ])('uses the last opposing damager for %s', (_cause, ...events) => {
    credit([entry, '|move|p1a: Spark|Boomburst|p2a: Shell', '|-damage|p2a: Shell|23/100', pivot, ...events]);
  });

  it('does not count HP costs as KOs and tracks the incoming slot after Shed Tail', () => {
    credit([...spikes, '|move|p2a: Mud|Belly Drum|p2a: Mud', '|-damage|p2a: Mud|50/100',
      '|-heal|p2a: Mud|100/100', '|move|p2a: Mud|Shed Tail|p2a: Mud', '|-damage|p2a: Mud|50/100',
      entry, '|-status|p2a: Shell|psn', pivot, ...hit, '|-damage|p2a: Shell|0 fnt|[from] psn']);
  });

  it('reports an ambiguous doubles deficit without guessing or logging identities', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      parseReplayLog([...field, '|switch|p1b: Ice|Arctovish|100/100', '|faint|p2a: Mud'].join('\n'));
      expect(warn).toHaveBeenCalledWith('[replay] KO count mismatch', { side: 'p1', kos: 0, opposingFaints: 1 });
    } finally {
      warn.mockRestore();
    }
  });
});
