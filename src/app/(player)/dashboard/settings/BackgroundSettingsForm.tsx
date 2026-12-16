'use client';

import { useCallback, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useAsyncOptions } from '@ui-sdk/react/async-options';
import { Checkbox, CheckboxGroup, CheckboxIndicator } from '@ui-sdk/react/checkbox';
import {
  Combobox,
  ComboboxChip,
  ComboboxChipRemove,
  ComboboxChips,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxLabel,
  ComboboxList,
  ComboboxStatus,
  ComboboxValue,
} from '@ui-sdk/react/combobox';
import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/react/radio';
import { CheckIcon, XIcon } from 'lucide-react';
import BackgroundArt from '@/components/backgrounds/BackgroundArt';
import SettingsSection from '@/components/player/SettingsSection';
import { useSettingsSave } from '@/components/player/settings-save';
import Alert from '@/components/ui/Alert';
import Button from '@/components/ui/Button';
import { useDataLocale, useFormatter, useMessages, useT } from '@/i18n/client';
import { toApiErrorLike, type ApiErrorLike } from '@/i18n/api-errors';
import { backgroundsMessages } from '@/i18n/messages/backgrounds';
import { errorsPlayers } from '@/i18n/messages/errors';
import { useApiErrorText } from '@/i18n/use-api-error';
import { backgroundPlatesUrl, drawsFigures, plateSource } from '@/lib/backgrounds/canvas';
import { ARRANGEMENTS, EFFECTS, MAX_FIGURES, type Arrangement, type Effect, type PlateSource } from '@/lib/backgrounds/engine';
import {
  BACKGROUND_KINDS,
  DEFAULT_PREFERENCE_SETTINGS,
  NATIVE_ARTS,
  resolveBackground,
  type BackgroundKind,
  type BackgroundPreference,
  type HalftoneSource,
  type NativeArt,
  type ResolvedBackground,
} from '@/lib/backgrounds/preference';
import { localizeSpecies } from '@/lib/pkmn/i18n/names/species';
import { cn } from '@/lib/utils/cn';
import type { ApiResult } from '@/types/api';

interface StoredView {
  stored: BackgroundPreference | null;
}

interface SpeciesOption {
  value: string;
  label: string;
  /** The Dex name, kept for the chips once the result list changes. */
  name: string;
}

/** The last save outcome: a message key, or the API's error. Never translated text. */
type SaveMessage = { type: 'success' } | { type: 'error'; key: 'saveFailed' | 'needOne' } | { type: 'error'; key: 'api'; error: ApiErrorLike };

const CARD =
  'flex cursor-pointer items-start gap-3 rounded-poke-md border border-hairline px-3 py-2.5 transition-colors duration-80 ease-out hover:bg-hover has-[[data-checked]]:border-hairline-strong has-[[data-checked]]:bg-accent-subtle has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-poke-focus has-[[data-disabled]]:cursor-not-allowed has-[[data-disabled]]:opacity-60';
const CHIP =
  'inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-2 rounded-poke-md border border-hairline px-3 text-body text-fg transition-colors duration-80 ease-out hover:bg-hover has-[[data-checked]]:border-hairline-strong has-[[data-checked]]:bg-accent-subtle has-[[data-checked]]:font-[550] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-poke-focus';
const RADIO = 'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-hairline-strong bg-surface outline-none data-[checked]:border-accent-fill';
const RADIO_DOT = 'h-2 w-2 rounded-full bg-accent-fill';
const BOX = 'flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border border-hairline-strong bg-surface outline-none data-[checked]:border-accent-fill data-[checked]:bg-accent-fill';

type Box = readonly [left: number, top: number, width: number, height: number];

/**
 * The profile header at its real size on a computer and on a phone (CSS pixels), with the blocks that carry its text
 * in percent of the card. The preview composes at that size and keeps heads off the same blocks as the header does.
 */
const HEADER_FRAMES: Record<'desktop' | 'phone', { size: { width: number; height: number }; plates: readonly Box[] }> = {
  desktop: {
    size: { width: 1368, height: 326 },
    plates: [[1.2, 4.9, 34.2, 35.2], [2.2, 44, 5.2, 8], [2.2, 58, 25.6, 17], [1.5, 80, 6.5, 9], [69, 5.2, 29.4, 12.2], [69.6, 20.4, 28.4, 72]],
  },
  phone: {
    size: { width: 354, height: 741 },
    plates: [[3.3, 1.5, 87.6, 23.3], [4.1, 26.1, 72.8, 29.6], [3.5, 59.4, 92.9, 5.5], [6.1, 66.1, 87.8, 32]],
  },
};

function HeaderPreview({ background, frame, label }: { background: ResolvedBackground; frame: keyof typeof HEADER_FRAMES; label: string }) {
  const { size, plates } = HEADER_FRAMES[frame];
  return (
    <figure className="flex flex-col gap-1.5">
      <div className="relative isolate overflow-hidden rounded-poke-md border border-hairline">
        <BackgroundArt background={background} className="w-full" composeSize={size} coverSelector="[data-bg-cover]" />
        {plates.map(([left, top, width, height], i) => (
          <span
            key={i}
            data-bg-cover=""
            aria-hidden="true"
            className="absolute rounded-[3px] border border-hairline bg-[color-mix(in_oklab,var(--surface)_55%,transparent)]"
            style={{ left: `${left}%`, top: `${top}%`, width: `${width}%`, height: `${height}%` }}
          />
        ))}
      </div>
      <figcaption className="text-caption text-fg-muted">{label}</figcaption>
    </figure>
  );
}

function sameSettings(a: BackgroundPreference, b: BackgroundPreference): boolean {
  const norm = (p: BackgroundPreference) => JSON.stringify({ ...p, effects: [...p.effects].sort() });
  return norm(a) === norm(b);
}

function Group({ legend, help, children }: { legend: string; help?: string; children: (labelledBy: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p id={`${id}-legend`} className="text-caption font-medium text-fg">
          {legend}
        </p>
        {help && <p className="text-caption text-fg-muted">{help}</p>}
      </div>
      {children(`${id}-legend`)}
    </div>
  );
}

interface BackgroundSettingsFormProps {
  /** `player_backgrounds` row; null until the player saves a choice (the default applies). */
  stored: BackgroundPreference | null;
  readFailed: boolean;
  /** The signature species the profile shows, ids in slot order. */
  signatureSpecies: string[];
  /** Dex names of the species above and the stored picks, keyed by id. */
  speciesNames: Record<string, string>;
}

/**
 * The "Background" settings card: kind, Showdown artwork, the halftone's Pokémon, count, arrangement and effects,
 * with a live preview. Changes report to the page's save bar; a save writes `PUT /api/players/me/background`.
 */
export default function BackgroundSettingsForm({ stored, readFailed, signatureSpecies, speciesNames }: BackgroundSettingsFormProps) {
  const t = useT(backgroundsMessages);
  const copy = useMessages(backgroundsMessages);
  const formatter = useFormatter();
  const dataLocale = useDataLocale();
  const errorText = useApiErrorText(errorsPlayers);
  const initial = useMemo<BackgroundPreference>(
    () => stored ?? { kind: signatureSpecies.length > 0 ? 'pattern' : 'off', ...DEFAULT_PREFERENCE_SETTINGS },
    [stored, signatureSpecies.length],
  );
  const [saved, setSaved] = useState<BackgroundPreference>(initial);
  const [draft, setDraft] = useState<BackgroundPreference>(initial);
  const [isDefault, setIsDefault] = useState(stored === null);
  const [names, setNames] = useState<Record<string, string>>(speciesNames);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<SaveMessage | null>(null);
  const [staleRead, setStaleRead] = useState(readFailed);
  const [query, setQuery] = useState('');
  // The plate manifest, to mark Pokémon that have no art yet; until it loads nothing is marked.
  const [plates, setPlates] = useState<PlateSource | null>(null);
  useEffect(() => {
    const base = backgroundPlatesUrl();
    if (!base) return;
    let cancelled = false;
    void plateSource(base).then((source) => {
      if (!cancelled) setPlates(source);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const hasArt = useCallback((id: string) => plates === null || plates.entry(id) !== null, [plates]);
  const hasSignatures = signatureSpecies.length > 0;
  const signatureCount = Math.min(MAX_FIGURES, signatureSpecies.length);
  const dirty = !sameSettings(draft, saved);

  const update = useCallback((patch: Partial<BackgroundPreference>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setMessage(null);
  }, []);

  const save = useCallback(async () => {
    if (draft.kind === 'halftone' && draft.source === 'pick' && draft.species.length === 0) {
      setMessage({ type: 'error', key: 'needOne' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch('/api/players/me/background', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const json = (await res.json()) as ApiResult<StoredView>;
      if (!res.ok || !json.success) {
        setMessage(!json.success && (json.error || json.code) ? { type: 'error', key: 'api', error: toApiErrorLike(json) } : { type: 'error', key: 'saveFailed' });
        return;
      }
      const next = json.data?.stored ?? draft;
      setSaved(next);
      setDraft(next);
      setIsDefault(false);
      setStaleRead(false);
      setMessage({ type: 'success' });
    } catch (err) {
      setMessage({ type: 'error', key: 'api', error: toApiErrorLike(err) });
    } finally {
      setSaving(false);
    }
  }, [draft]);
  const reset = useCallback(() => {
    setDraft(saved);
    setMessage(null);
  }, [saved]);
  const hasSaveBar = useSettingsSave('background', { dirty, saving, save, reset });

  const speciesLabel = useCallback((id: string) => localizeSpecies(names[id] ?? id, dataLocale), [names, dataLocale]);
  const search = useAsyncOptions<SpeciesOption>(async (query, { signal }) => {
    if (query.trim().length < 2) return [];
    const res = await fetch(`/api/pkmn/search?type=species&q=${encodeURIComponent(query.trim())}`, { signal });
    if (!res.ok) throw new Error(`species search answered ${res.status}`);
    const json = (await res.json()) as ApiResult<{ name: string; id: string }[]>;
    if (!json.success) throw new Error('species search failed');
    return (json.data ?? []).slice(0, 30).map((s) => ({ value: s.id, label: localizeSpecies(s.name, dataLocale), name: s.name }));
  });

  const resolved = resolveBackground(isDefault && !dirty ? null : draft, signatureSpecies);
  const withoutArt = drawsFigures(resolved) ? resolved.species.filter((id) => !hasArt(id)) : [];

  const messageText =
    message === null ? null : message.type === 'success' ? t('saved') : message.key === 'api' ? errorText(message.error) : message.key === 'needOne' ? t('picker.needOne') : t('saveFailed');

  return (
    <SettingsSection icon="star-piece" title={t('title')} description={t('intro')}>
      {staleRead && (
        <Alert variant="warning" className="mb-4">
          {t('staleRead')}
        </Alert>
      )}

      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {/* Preview */}
        <div className="flex flex-col gap-2">
          <p className="text-caption font-medium text-fg">{t('preview.label')}</p>
          {drawsFigures(resolved) ? (
            <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_7.5rem]">
              <HeaderPreview background={resolved} frame="desktop" label={t('preview.desktop')} />
              <div className="w-32 sm:w-auto">
                <HeaderPreview background={resolved} frame="phone" label={t('preview.phone')} />
              </div>
            </div>
          ) : (
            <div className="flex h-44 items-center justify-center rounded-poke-md border border-hairline bg-sunken px-4 text-center text-body text-fg-muted sm:h-52">
              {resolved.kind === 'native'
                  ? t('preview.native')
                  : resolved.kind === 'off' && draft.kind === 'off'
                    ? t('preview.off')
                    : t('preview.empty')}
            </div>
          )}
          {withoutArt.length > 0 && (
            <p className="text-caption text-fg-muted">{t('preview.missingArt', { names: formatter.list(withoutArt.map(speciesLabel)) })}</p>
          )}
          {isDefault && !dirty && <p className="text-caption text-fg-muted">{t('defaultNote')}</p>}
        </div>

        <fieldset disabled={saving} className="flex flex-col gap-5">
          <Group legend={t('kind.legend')}>
            {(labelledBy) => (
              <RadioGroup<BackgroundKind>
                aria-labelledby={labelledBy}
                value={draft.kind}
                onValueChange={(kind) => {
                  if (!kind) return;
                  update({
                    kind,
                    ...(kind === 'native' && draft.nativeArt === null ? { nativeArt: NATIVE_ARTS[0] } : {}),
                    ...(kind === 'halftone' && !hasSignatures && draft.source === 'signatures' ? { source: 'pick' as const } : {}),
                  });
                }}
                className="grid gap-2 sm:grid-cols-2"
              >
                {BACKGROUND_KINDS.map((kind) => (
                  <label key={kind} className={CARD}>
                    <Radio value={kind} className={RADIO}>
                      <RadioIndicator className={RADIO_DOT} />
                    </Radio>
                    <span className="min-w-0">
                      <span className="block text-body font-[550] text-fg">{copy.kind.options[kind].label}</span>
                      <span className="block text-body text-fg-muted">{copy.kind.options[kind].help}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            )}
          </Group>

          {draft.kind === 'native' && (
            <Group legend={t('native.legend')}>
              {(labelledBy) => (
                <RadioGroup<NativeArt> aria-labelledby={labelledBy} value={draft.nativeArt} onValueChange={(art) => art && update({ nativeArt: art })} className="flex flex-wrap gap-2">
                  {NATIVE_ARTS.map((art) => (
                    <label key={art} className={CHIP}>
                      <Radio value={art} className="sr-only" />
                      {copy.native.options[art]}
                    </label>
                  ))}
                </RadioGroup>
              )}
            </Group>
          )}

          {draft.kind === 'pattern' && <p className="text-body text-fg-muted">{t('pattern.count', { count: signatureCount })}</p>}

          {draft.kind === 'halftone' && (
            <>
              <Group legend={t('source.legend')} help={hasSignatures ? undefined : t('source.noSignatures')}>
                {(labelledBy) => (
                  <RadioGroup<HalftoneSource> aria-labelledby={labelledBy} value={draft.source} onValueChange={(source) => source && update({ source })} className="flex flex-wrap gap-2">
                    <label className={CHIP}>
                      <Radio value="signatures" disabled={!hasSignatures} className="sr-only" />
                      {t('source.signatures')}
                    </label>
                    <label className={CHIP}>
                      <Radio value="pick" className="sr-only" />
                      {t('source.pick')}
                    </label>
                  </RadioGroup>
                )}
              </Group>

              {draft.source === 'signatures' && hasSignatures && (
                <Group legend={t('count.legend')}>
                  {(labelledBy) => (
                    <RadioGroup<string>
                      aria-labelledby={labelledBy}
                      value={String(Math.min(draft.figureCount, signatureCount))}
                      onValueChange={(count) => count && update({ figureCount: Number(count) })}
                      className="flex flex-wrap gap-2"
                    >
                      {Array.from({ length: signatureCount }, (_, i) => i + 1).map((n) => (
                        <label key={n} className={cn(CHIP, 'tabular-nums')}>
                          <Radio value={String(n)} className="sr-only" />
                          {formatter.number(n)}
                        </label>
                      ))}
                    </RadioGroup>
                  )}
                </Group>
              )}

              {draft.source === 'pick' && (
                <Combobox<string, true>
                  multiple
                  maxSelected={MAX_FIGURES}
                  value={draft.species}
                  onValueChange={(species: string[]) => {
                    const known = new Map(search.items.map((o) => [o.value, o.name]));
                    setNames((prev) => {
                      const next = { ...prev };
                      for (const id of species) if (!next[id] && known.has(id)) next[id] = known.get(id) ?? id;
                      return next;
                    });
                    update({ species });
                  }}
                  items={search.items}
                  filter={false}
                  status={search.status}
                  onQueryChange={(next) => {
                    setQuery(next);
                    search.setQuery(next);
                  }}
                  itemToLabel={speciesLabel}
                >
                  <div className="flex flex-col gap-2">
                    <ComboboxLabel className="text-caption font-medium text-fg">{t('picker.label', { count: draft.species.length, max: MAX_FIGURES })}</ComboboxLabel>
                    <ComboboxChips className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-poke-md border border-hairline-strong bg-surface px-2 py-1.5 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-poke-focus">
                      <ComboboxValue>
                        {(state) =>
                          (state.value as string[]).map((id) => (
                            <ComboboxChip key={id} value={id} className="inline-flex items-center gap-1 rounded-poke-sm border border-hairline bg-accent-subtle py-0.5 pl-2 pr-1 text-body text-fg data-[highlighted]:border-hairline-strong">
                              {speciesLabel(id)}
                              {!hasArt(id) && <span className="text-caption text-fg-muted">{t('picker.noArt')}</span>}
                              <ComboboxChipRemove aria-label={t('picker.remove', { name: speciesLabel(id) })} className="inline-flex h-6 w-6 items-center justify-center rounded-poke-sm text-fg-muted hover:bg-hover hover:text-fg">
                                <XIcon aria-hidden="true" className="h-3.5 w-3.5" />
                              </ComboboxChipRemove>
                            </ComboboxChip>
                          ))
                        }
                      </ComboboxValue>
                      <ComboboxInput placeholder={t('picker.placeholder')} className="min-w-32 flex-1 bg-transparent px-1 py-1 text-body text-fg outline-none placeholder:text-fg-muted" />
                    </ComboboxChips>
                  </div>
                  <ComboboxContent className="z-50 max-h-72 w-[var(--anchor-width)] overflow-y-auto rounded-poke-md border border-hairline-strong bg-elevated p-1 text-body text-fg shadow-surface-2">
                    <ComboboxStatus className="px-3 py-1.5 text-caption text-fg-muted">
                      {(state) => (state.status === 'error' ? t('picker.failed') : state.loading ? t('picker.searching') : query.trim().length >= 2 ? t('picker.results', { count: state.count }) : null)}
                    </ComboboxStatus>
                    <ComboboxEmpty className="px-3 py-1.5 text-caption text-fg-muted">
                      {(state) => (state.empty && !state.loading && state.query.trim().length >= 2 ? t('picker.empty', { query: state.query.trim() }) : null)}
                    </ComboboxEmpty>
                    <ComboboxList>
                      {(state) =>
                        (state.items as SpeciesOption[]).map((item) => (
                          <ComboboxItem key={item.value} value={item.value} label={item.label} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-poke-sm px-3 py-1.5 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 data-[highlighted]:bg-hover">
                            {(itemState) => (
                              <>
                                <span className="min-w-0 flex-1">{item.label}</span>
                                {itemState.maxReached && <span className="text-caption text-fg-muted">{t('picker.limit')}</span>}
                                <ComboboxItemIndicator>
                                  <CheckIcon aria-hidden="true" className="h-4 w-4 text-accent-ink" />
                                </ComboboxItemIndicator>
                              </>
                            )}
                          </ComboboxItem>
                        ))
                      }
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
              )}

              <Group legend={t('arrangement.legend')}>
                {(labelledBy) => (
                  <RadioGroup<Arrangement> aria-labelledby={labelledBy} value={draft.arrangement} onValueChange={(arrangement) => arrangement && update({ arrangement })} className="grid gap-2 sm:grid-cols-2">
                    {ARRANGEMENTS.map((arrangement) => (
                      <label key={arrangement} className={CARD}>
                        <Radio value={arrangement} className={RADIO}>
                          <RadioIndicator className={RADIO_DOT} />
                        </Radio>
                        <span className="min-w-0">
                          <span className="block text-body font-[550] text-fg">{copy.arrangement.options[arrangement].label}</span>
                          <span className="block text-body text-fg-muted">{copy.arrangement.options[arrangement].help}</span>
                        </span>
                      </label>
                    ))}
                  </RadioGroup>
                )}
              </Group>

              <Group legend={t('effects.legend')} help={t('effects.help')}>
                {(labelledBy) => (
                  <CheckboxGroup<Effect> aria-labelledby={labelledBy} value={draft.effects} onValueChange={(effects) => update({ effects: [...effects] })} className="flex flex-wrap gap-2">
                    {EFFECTS.map((effect) => (
                      <label key={effect} className={CHIP}>
                        <Checkbox value={effect} className={BOX}>
                          <CheckboxIndicator>
                            <CheckIcon aria-hidden="true" className="h-3 w-3 text-tier-ink" />
                          </CheckboxIndicator>
                        </Checkbox>
                        {copy.effects.options[effect]}
                      </label>
                    ))}
                  </CheckboxGroup>
                )}
              </Group>
            </>
          )}
        </fieldset>

        {message && messageText && (
          <Alert variant={message.type === 'success' ? 'success' : 'error'}>
            {messageText}
          </Alert>
        )}

        {!hasSaveBar && (
          <div>
            <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!dirty}>
              {t('save')}
            </Button>
          </div>
        )}
      </form>
    </SettingsSection>
  );
}
