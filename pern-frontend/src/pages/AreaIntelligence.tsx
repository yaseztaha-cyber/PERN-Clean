import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { apiClient } from '../lib/api-client';
import { useI18n } from '../lib/i18n';
import { Btn, Pill } from '../components/ui';
import { PageBar, Section, Panel, EmptyNote, Tag } from '../components/page-kit';
import { PageIntro } from '../components/ux1/PageIntro';
import { useToast } from '../components/Toast';
import { Loader2, MapPin, Save, BookmarkPlus } from 'lucide-react';

/**
 * Phase 9 W1 — Environmental Area Intelligence.
 *
 * One location/AOI profile built from persisted evidence only
 * (GET /api/environmental/investigation/profile). Sections render only for
 * domains with real supporting data; absent domains are availability notes.
 * Save / watchlist writes go through the tenant+owner-scoped W7 routes and
 * are shown as saved only after the server confirms.
 *
 * Deep links: Explorer spellings `?lat=&lng=&r=` (r = degrees, forwarded as
 * r_deg) and the `?area=lat,lon[,radius_km]` form both work.
 */

export interface AreaSelection {
  lat: number;
  lng: number;
  /** Radius in km when known (from ?area= or the form); r_deg kept separate. */
  radiusKm?: number;
  /** Explorer-style radius in degrees, when the link used ?r=. */
  rDeg?: number;
}

/** Mirrors Explorer.parseAoiParams semantics: missing/blank/0,0 never become an AOI. */
export function parseAreaParams(params: URLSearchParams): AreaSelection | null {
  const area = params.get('area');
  if (area && area.trim() !== '') {
    const parts = area.split(',').map((s) => s.trim()).filter((s) => s !== '');
    if (parts.length >= 2 && parts.length <= 3) {
      const [lat, lng, radiusKm] = parts.map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180 && !(lat === 0 && lng === 0)) {
        const badRadius = parts.length === 3 && (!Number.isFinite(radiusKm) || radiusKm <= 0);
        return badRadius ? null : { lat, lng, radiusKm: parts.length === 3 ? radiusKm : undefined };
      }
    }
    return null;
  }
  const latRaw = params.get('lat');
  const lngRaw = params.get('lng');
  if (latRaw === null || lngRaw === null || latRaw.trim() === '' || lngRaw.trim() === '') return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  const rRaw = Number(params.get('r'));
  const rDeg = Number.isFinite(rRaw) && rRaw > 0 ? rRaw : undefined;
  const rKm = Number(params.get('radius_km'));
  return { lat, lng, rDeg, radiusKm: Number.isFinite(rKm) && rKm > 0 ? rKm : undefined };
}

export function buildProfileQuery(sel: AreaSelection): string {
  const q = new URLSearchParams();
  q.set('lat', String(sel.lat));
  q.set('lng', String(sel.lng));
  if (sel.radiusKm !== undefined) q.set('radius_km', String(sel.radiusKm));
  else if (sel.rDeg !== undefined) q.set('r_deg', String(sel.rDeg));
  return q.toString();
}

/** Mirrors backend savedInvestigationPayload() value shape (W7 route contract). */
export function buildSavePayload(sel: AreaSelection, locationLabel?: string) {
  const ref = `${sel.lat},${sel.lng}`;
  return {
    title: `Area investigation ${ref}`,
    location_label: (locationLabel || '').trim() || ref,
    device_id: null,
    variable: null,
    period_start: null,
    period_end: null,
    status: 'open',
    notes: `Saved from Area Intelligence for ${ref}.`,
    parameters: {
      lat: sel.lat,
      lon: sel.lng,
      radius_km: sel.radiusKm ?? null,
      profile_version: '1.0.0',
    },
  };
}

export function buildWatchlistLocationItem(sel: AreaSelection, label?: string) {
  const ref = `${sel.lat},${sel.lng}`;
  return {
    item_type: 'location',
    item_ref: ref,
    label: (label || '').trim() || ref,
    metadata: { lat: sel.lat, lon: sel.lng, radius_km: sel.radiusKm ?? null },
  };
}

function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    for (const k of ['finding', 'statement', 'text', 'message', 'reason', 'label']) {
      if (typeof o[k] === 'string' && o[k]) return String(o[k]);
    }
    return JSON.stringify(v);
  }
  return String(v ?? '');
}

function strList(v: unknown): string[] {
  return Array.isArray(v) ? v.map(textOf).filter(Boolean) : [];
}

const inputCls = 'w-full px-3 py-2 rounded-[var(--radius-sm)] text-sm border border-[var(--border)] bg-[var(--surface)] text-[var(--text-primary)]';

export default function AreaIntelligencePage() {
  const { t } = useI18n();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = useMemo(() => parseAreaParams(searchParams), []); // read once, like Explorer
  const [latInput, setLatInput] = useState(initial ? String(initial.lat) : '');
  const [lngInput, setLngInput] = useState(initial ? String(initial.lng) : '');
  const [radiusInput, setRadiusInput] = useState(initial?.radiusKm !== undefined ? String(initial.radiusKm) : '');
  const [selection, setSelection] = useState<AreaSelection | null>(initial);
  const [profile, setProfile] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchlists, setWatchlists] = useState<Array<{ id: unknown; name: string }>>([]);
  const [watchlistId, setWatchlistId] = useState('');
  const [saving, setSaving] = useState<string | null>(null);

  const loadProfile = useCallback(async (sel: AreaSelection) => {
    setLoading(true);
    setError(null);
    try {
      const res: any = await apiClient.get(`/environmental/investigation/profile?${buildProfileQuery(sel)}`);
      setProfile(res && typeof res === 'object' ? res : null);
      if (!res || typeof res !== 'object') setError('The server returned an unreadable profile. Nothing was invented to fill the gap.');
    } catch {
      setProfile(null);
      setError('The area profile could not be loaded from the server. Evidence sections are never synthesised locally — check the backend is reachable and retry.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selection) loadProfile(selection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    apiClient.get<any>('/reports/watchlists')
      .then((r: any) => {
        const rows = Array.isArray(r) ? r : Array.isArray(r?.watchlists) ? r.watchlists : [];
        const mapped = rows.filter((w: any) => w && w.id !== undefined && w.name).map((w: any) => ({ id: w.id, name: String(w.name) }));
        setWatchlists(mapped);
        if (mapped[0]) setWatchlistId(String(mapped[0].id));
      })
      .catch(() => setWatchlists([]));
  }, []);

  const investigate = () => {
    const lat = Number(latInput);
    const lng = Number(lngInput);
    if (latInput.trim() === '' || lngInput.trim() === '' || !Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || (lat === 0 && lng === 0)) {
      toast('Enter a valid latitude (−90…90) and longitude (−180…180); 0,0 is not treated as a place.', 'error');
      return;
    }
    const rKm = Number(radiusInput);
    const sel: AreaSelection = { lat, lng, radiusKm: radiusInput.trim() !== '' && Number.isFinite(rKm) && rKm > 0 ? rKm : undefined };
    setSelection(sel);
    const params = new URLSearchParams();
    params.set('lat', String(lat));
    params.set('lng', String(lng));
    if (sel.radiusKm !== undefined) params.set('radius_km', String(sel.radiusKm));
    setSearchParams(params, { replace: true });
    loadProfile(sel);
  };

  const saveInvestigation = async () => {
    if (!selection) return;
    setSaving('save');
    try {
      await apiClient.post('/reports/investigations', buildSavePayload(selection));
      toast('Investigation saved on the server — reopen it any time from Reports.', 'success');
    } catch {
      toast('Investigation could not be saved — the server did not confirm the save, so it is not shown as saved.', 'error');
    } finally {
      setSaving(null);
    }
  };

  const addToWatchlist = async () => {
    if (!selection || !watchlistId) {
      toast('Create or select a watchlist first (Reports → Saved investigations & watchlists).', 'error');
      return;
    }
    setSaving('watch');
    try {
      await apiClient.post(`/reports/watchlists/${watchlistId}/items`, buildWatchlistLocationItem(selection));
      toast('Location added to the watchlist.', 'success');
    } catch {
      toast('Could not add to the watchlist — the server did not confirm it.', 'error');
    } finally {
      setSaving(null);
    }
  };

  const sections: any[] = Array.isArray(profile?.sections) ? profile.sections : [];
  const absent: any[] = Array.isArray(profile?.absent_sections) ? profile.absent_sections : [];
  const findings = strList(profile?.findings);
  const limitations = strList(profile?.limitations);
  const missing = strList(profile?.missing_information);
  const nextSteps = strList(profile?.next_steps);

  return (
    <div className="mx-auto max-w-[1200px]">
      <PageBar
        eyebrow={t('nav.areaIntelligence', 'Area Intelligence')}
        title={t('areaIntelligence.title', 'Environmental Area Intelligence')}
        context={<span>{t('areaIntelligence.subtitle', 'One evidence-grounded profile per place — persisted observations only, with provenance, uncertainty and explicit gaps.')}</span>}
        actions={
          selection ? (
            <>
              <Btn variant="primary" size="sm" onClick={saveInvestigation} disabled={saving !== null}>
                {saving === 'save' ? <Loader2 size={12} className="animate-spin" /> : <Save size={12} />} Save investigation
              </Btn>
              <Btn variant="ghost" size="sm" onClick={addToWatchlist} disabled={saving !== null || watchlists.length === 0}>
                {saving === 'watch' ? <Loader2 size={12} className="animate-spin" /> : <BookmarkPlus size={12} />} Watch this place
              </Btn>
              {profile?.status ? <Pill tone={profile.status === 'grounded' ? 'emerald' : 'amber'}>{String(profile.status)}</Pill> : null}
            </>
          ) : undefined
        }
      />
      <PageIntro
        question="What is happening environmentally in this specific place?"
        detail="Pick a location (or arrive from a map/Explorer deep link ?lat=&lng=&r= or ?area=lat,lon). Only domains with persisted evidence become sections; missing domains are listed as gaps, never filled with invented data. Save the investigation or watch the place to follow it from Reports."
        next={[
          { label: 'Open in Explorer', to: initial ? `/explorer?lat=${initial.lat}&lng=${initial.lng}` : '/explorer' },
          { label: 'Saved investigations & watchlists', to: '/reports' },
          { label: 'Forecasts', to: '/predictions' },
        ]}
      />

      <Section title="Place" desc="Coordinates are required — no default location is assumed.">
        <Panel>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block text-xs text-[var(--text-secondary)]">
              Latitude
              <input className={inputCls} inputMode="decimal" placeholder="e.g. 30.05" value={latInput} onChange={(e) => setLatInput(e.target.value)} />
            </label>
            <label className="block text-xs text-[var(--text-secondary)]">
              Longitude
              <input className={inputCls} inputMode="decimal" placeholder="e.g. 31.25" value={lngInput} onChange={(e) => setLngInput(e.target.value)} />
            </label>
            <label className="block text-xs text-[var(--text-secondary)]">
              Radius (km, optional)
              <input className={inputCls} inputMode="decimal" placeholder="server default" value={radiusInput} onChange={(e) => setRadiusInput(e.target.value)} />
            </label>
            <div className="flex items-end gap-2">
              <Btn variant="primary" size="sm" onClick={investigate} disabled={loading}>
                {loading ? <Loader2 size={12} className="animate-spin" /> : <MapPin size={12} />} Investigate
              </Btn>
            </div>
          </div>
          {selection ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
              <MapPin size={13} />
              <span className="font-mono">{selection.lat}, {selection.lng}</span>
              {profile?.location?.radius_km != null ? <Tag>{String(profile.location.radius_km)} km radius</Tag> : null}
              {profile?.generated_at ? <span>profile generated {String(profile.generated_at)}</span> : null}
            </div>
          ) : (
            <p className="mt-3 text-sm text-[var(--text-tertiary)]">No place selected yet. Enter coordinates above, or open a map/Explorer area link.</p>
          )}
          {watchlists.length > 0 && (
            <label className="mt-3 block max-w-xs text-xs text-[var(--text-secondary)]">
              Watchlist for “Watch this place”
              <select className={inputCls} value={watchlistId} onChange={(e) => setWatchlistId(e.target.value)}>
                {watchlists.map((w) => <option key={String(w.id)} value={String(w.id)}>{w.name}</option>)}
              </select>
            </label>
          )}
        </Panel>
      </Section>

      {loading && (
        <Section title="Profile"><Panel><span className="inline-flex items-center gap-2 text-sm text-[var(--text-secondary)]"><Loader2 size={14} className="animate-spin" /> Loading persisted evidence for this area…</span></Panel></Section>
      )}

      {!loading && error && (
        <Section title="Profile"><Panel><EmptyNote title="Profile unavailable">{error}</EmptyNote></Panel></Section>
      )}

      {!loading && !error && profile && (
        <>
          <Section title="Findings" desc="Deterministic findings over persisted evidence; forecast and virtual-estimate classes are labelled, never presented as measurements.">
            <Panel>
              {findings.length === 0 ? (
                <EmptyNote title="No grounded findings">No finding could be derived from the persisted evidence in this area and window. Absence of a finding is not evidence of absence.</EmptyNote>
              ) : (
                <ul className="list-disc space-y-1 pl-5 text-sm text-[var(--text-primary)]">
                  {findings.map((f, i) => <li key={i}>{f}</li>)}
                </ul>
              )}
            </Panel>
          </Section>

          {sections.map((s: any, i: number) => (
            <Section key={`${s.domain}-${i}`} title={String(s.domain || 'domain')} desc={`${s.records ?? 0} persisted record(s)${s.observation_window?.first_at ? ` · observed ${s.observation_window.first_at} → ${s.observation_window.last_at || ''}` : ''}`}>
              <Panel>
                <div className="flex flex-wrap gap-1.5">
                  {(Array.isArray(s.source_classes) ? s.source_classes : []).map((c: any, j: number) => (
                    <Tag key={j} tone="accent">{c.label || c.key} · {c.records}</Tag>
                  ))}
                  {(Array.isArray(s.geographic_scopes) ? s.geographic_scopes : []).map((g: unknown, j: number) => (
                    <Tag key={`g-${j}`}>{String(g)}</Tag>
                  ))}
                </div>
                <ul className="mt-3 space-y-1 text-sm text-[var(--text-secondary)]">
                  {(Array.isArray(s.sources) ? s.sources : []).map((src: any, j: number) => (
                    <li key={j}>
                      <span className="text-[var(--text-primary)]">{String(src.source_type)}</span> ({src.class_label || src.class || 'unknown'}) — {src.records} record(s)
                      {Array.isArray(src.variables) && src.variables.length ? <> · variables: {src.variables.join(', ')}</> : null}
                      {Array.isArray(src.scopes) && src.scopes.length ? <> · scope: {src.scopes.join(', ')}</> : null}
                    </li>
                  ))}
                </ul>
                {(Array.isArray(s.units) ? s.units : []).filter((u: any) => u.unit).map((u: any, j: number) => (
                  <span key={`u-${j}`} className="mr-3 mt-2 inline-block font-mono text-xs text-[var(--text-tertiary)]">{u.variable}: {u.unit}</span>
                ))}
                {s.availability_note ? <p className="mt-3 text-xs text-[var(--text-tertiary)]">{String(s.availability_note)}</p> : null}
                {s.retrieval_note ? <p className="mt-1 text-xs text-[var(--text-tertiary)]">{String(s.retrieval_note)}</p> : null}
              </Panel>
            </Section>
          ))}

          {absent.length > 0 && (
            <Section title="No evidence in this area" desc="These domains have no persisted evidence for the requested area/window. They are shown as gaps, not data.">
              <Panel>
                <ul className="space-y-1 text-sm text-[var(--text-secondary)]">
                  {absent.map((a: any, i: number) => <li key={i}><span className="text-[var(--text-primary)]">{String(a.domain)}</span> — {textOf(a.reason)}</li>)}
                </ul>
              </Panel>
            </Section>
          )}

          {(limitations.length > 0 || missing.length > 0 || nextSteps.length > 0) && (
            <Section title="Uncertainty, gaps & next steps">
              <Panel>
                {limitations.length > 0 && (<><h3 className="text-sm font-medium">Limitations</h3><ul className="mb-3 list-disc pl-5 text-sm text-[var(--text-secondary)]">{limitations.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
                {missing.length > 0 && (<><h3 className="text-sm font-medium">Missing information</h3><ul className="mb-3 list-disc pl-5 text-sm text-[var(--text-secondary)]">{missing.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
                {nextSteps.length > 0 && (<><h3 className="text-sm font-medium">Next steps</h3><ul className="list-disc pl-5 text-sm text-[var(--text-secondary)]">{nextSteps.map((x, i) => <li key={i}>{x}</li>)}</ul></>)}
              </Panel>
            </Section>
          )}

          <p className="mt-6 text-xs text-[var(--text-tertiary)]">
            Saved state lives in <Link className="underline" to="/reports">Reports → Saved investigations &amp; watchlists</Link> and survives refresh. Virtual estimates are never shown here as physical measurements.
          </p>
        </>
      )}
    </div>
  );
}
