'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AD_ACCOUNT_HELP,
  type AdAccountLinkView,
  type VisibleAdAccount,
} from '@/lib/marketing/adAccountLinks';

interface Directory {
  locations: AdAccountLinkView[];
  accounts: VisibleAdAccount[];
  canShare: boolean;
  linksReady: boolean;
  accountsError: string | null;
  linksError: string | null;
}

const selectClass =
  'w-full min-w-0 rounded-md border border-border-gold bg-darkest px-3 py-2 text-sm text-cream-light focus:border-gold focus:outline-none';
const primaryButtonClass =
  'inline-flex min-h-11 w-full items-center justify-center rounded-md bg-gold px-4 py-2 text-sm font-semibold text-dark hover:bg-gold-hover disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto';
const secondaryButtonClass =
  'inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-gold bg-darkest px-4 py-2 text-sm font-semibold text-cream-light hover:border-gold disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto';

async function readError(response: Response): Promise<string> {
  try {
    const body = await response.json() as { error?: unknown };
    return typeof body.error === 'string' && body.error.trim() ? body.error : 'Request failed';
  } catch {
    return 'Request failed';
  }
}

function useAdAccountDirectory(): Directory & { loading: boolean; reload: () => void } {
  const [directory, setDirectory] = useState<Directory>({
    locations: [],
    accounts: [],
    canShare: false,
    linksReady: true,
    accountsError: null,
    linksError: null,
  });
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((value) => value + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      fetch('/api/marketing/ad-account-links', { signal: controller.signal }),
      fetch('/api/marketing/ad-accounts', { signal: controller.signal }),
    ]).then(async ([linksResponse, accountsResponse]) => {
      let locations: AdAccountLinkView[] = [];
      let canShare = false;
      let linksReady = true;
      let linksError: string | null = null;
      if (linksResponse.ok) {
        const links = await linksResponse.json() as {
          locations?: AdAccountLinkView[];
          can_share?: boolean;
          links_ready?: boolean;
        };
        locations = Array.isArray(links.locations) ? links.locations : [];
        canShare = links.can_share === true;
        linksReady = links.links_ready !== false;
      } else {
        linksError = await readError(linksResponse);
      }
      let accounts: VisibleAdAccount[] = [];
      let accountsError: string | null = null;
      if (accountsResponse.ok) {
        const body = await accountsResponse.json() as { accounts?: VisibleAdAccount[] };
        accounts = Array.isArray(body.accounts) ? body.accounts : [];
      } else {
        accountsError = await readError(accountsResponse);
      }
      if (controller.signal.aborted) return;
      setDirectory({ locations, accounts, canShare, linksReady, accountsError, linksError });
    }).catch((error: unknown) => {
      if (error instanceof Error && error.name === 'AbortError') return;
      if (controller.signal.aborted) return;
      setDirectory((current) => ({
        ...current,
        linksError: error instanceof Error ? error.message : 'Ad accounts could not be loaded',
      }));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [reloadKey]);

  return { ...directory, loading, reload };
}

function LocationEditor({
  location,
  accounts,
  linksReady,
  showShareToggle,
  onSaved,
}: {
  location: AdAccountLinkView;
  accounts: VisibleAdAccount[];
  linksReady: boolean;
  showShareToggle: boolean;
  onSaved: (locationId: string, link: AdAccountLinkView | null) => void;
}) {
  const [selected, setSelected] = useState(location.ad_account_id ?? '');
  const [allowShared, setAllowShared] = useState(location.allow_shared);
  useEffect(() => {
    setSelected(location.ad_account_id ?? '');
    setAllowShared(location.allow_shared);
  }, [location.ad_account_id, location.allow_shared]);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const visible = accounts.some((account) => account.id === selected);
  const orphan = Boolean(location.ad_account_id) && !accounts.some((account) => account.id === location.ad_account_id);

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch('/api/marketing/ad-account-links', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          location_id: location.location_id,
          ad_account_id: selected,
          allow_shared: showShareToggle ? allowShared : false,
        }),
      });
      if (!response.ok) throw new Error(await readError(response));
      const body = await response.json() as { link?: AdAccountLinkView };
      if (body.link) onSaved(location.location_id, body.link);
      setMessage({ kind: 'ok', text: 'Saved' });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Save failed' });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/marketing/ad-account-links?location_id=${encodeURIComponent(location.location_id)}`,
        { method: 'DELETE' },
      );
      if (!response.ok) throw new Error(await readError(response));
      setSelected('');
      setAllowShared(false);
      onSaved(location.location_id, {
        ...location,
        ad_account_id: null,
        ad_account_name: null,
        allow_shared: false,
      });
      setMessage({ kind: 'ok', text: 'Removed' });
    } catch (error) {
      setMessage({ kind: 'error', text: error instanceof Error ? error.message : 'Remove failed' });
    } finally {
      setSaving(false);
    }
  }

  const current = location.ad_account_id
    ? `${location.ad_account_name || location.ad_account_id} (${location.ad_account_id})`
    : 'Not linked';

  return (
    <div className="rounded-xl border border-border-gold bg-darker/60 p-4">
      <div className="mb-3 min-w-0">
        <div className="text-sm font-semibold text-cream-light">{location.location_name}</div>
        {location.tenant_name ? (
          <div className="text-xs text-text-light">{location.tenant_name}</div>
        ) : null}
        <div className="mt-1 text-xs text-text-light">Current: {current}</div>
        {location.allow_shared ? (
          <div className="mt-1 text-xs text-gold">HQ marked this account as shared.</div>
        ) : null}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="min-w-0 flex-1" htmlFor={`ad-account-${location.location_id}`}>
          <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-text-light">
            Ad account
          </span>
          <select
            id={`ad-account-${location.location_id}`}
            className={selectClass}
            value={selected}
            onChange={(event) => setSelected(event.target.value)}
            disabled={!linksReady || saving}
          >
            <option value="">Select an ad account</option>
            {orphan && location.ad_account_id ? (
              <option value={location.ad_account_id}>
                {(location.ad_account_name || location.ad_account_id)} — not in the visible list
              </option>
            ) : null}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name} ({account.id})
              </option>
            ))}
          </select>
        </label>
        {showShareToggle ? (
          <label className="flex min-h-11 items-center gap-2 text-sm text-cream-light">
            <input
              type="checkbox"
              className="h-4 w-4 accent-gold"
              checked={allowShared}
              onChange={(event) => setAllowShared(event.target.checked)}
              disabled={!linksReady || saving}
            />
            Allow shared
          </label>
        ) : null}
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => void save()}
            disabled={!linksReady || saving || !selected || !visible}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className={secondaryButtonClass}
            onClick={() => void remove()}
            disabled={!linksReady || saving || !location.ad_account_id}
          >
            Remove
          </button>
        </div>
      </div>
      {message ? (
        <p className={`mt-3 text-sm ${message.kind === 'ok' ? 'text-success' : 'text-danger'}`} role="status">
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

export function AdAccountSettings({ mode }: { mode: 'location' | 'hq' }) {
  const directory = useAdAccountDirectory();
  const [saved, setSaved] = useState<Record<string, AdAccountLinkView>>({});
  const locations = directory.locations.map((location) => saved[location.location_id] ?? location);

  function onSaved(locationId: string, link: AdAccountLinkView | null) {
    if (!link) return;
    setSaved((current) => ({ ...current, [locationId]: link }));
  }

  const showHelp = !directory.loading && (
    directory.accounts.length === 0
    || locations.some((location) => (
      Boolean(location.ad_account_id)
      && !directory.accounts.some((account) => account.id === location.ad_account_id)
    ))
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-text-light">
        {mode === 'hq'
          ? 'Assign the Meta ad account Clubhouse uses for each location. Turn on Allow shared only when one account should report for more than one location.'
          : 'Choose the Meta ad account Clubhouse should use for this location’s marketing report.'}
      </p>
      {directory.loading ? <p className="text-sm text-text-light">Loading…</p> : null}
      {directory.linksError ? (
        <p className="text-sm text-danger" role="alert">{directory.linksError}</p>
      ) : null}
      {directory.accountsError ? (
        <p className="text-sm text-danger" role="alert">{directory.accountsError}</p>
      ) : null}
      {!directory.loading && !directory.linksError && !directory.linksReady ? (
        <p className="text-sm text-text-light">
          Ad account assignment isn&apos;t available yet. Reporting still uses the existing map until this update is applied.
        </p>
      ) : null}
      {!directory.loading && !directory.linksError && locations.length === 0 ? (
        <p className="text-sm text-text-light">No locations are assigned to this login.</p>
      ) : null}
      <div className="space-y-3">
        {locations.map((location) => (
          <LocationEditor
            key={location.location_id}
            location={location}
            accounts={directory.accounts}
            linksReady={directory.linksReady}
            showShareToggle={mode === 'hq' && directory.canShare}
            onSaved={onSaved}
          />
        ))}
      </div>
      {showHelp ? <p className="text-sm text-text-light">{AD_ACCOUNT_HELP}</p> : null}
    </div>
  );
}

export function LocationAdAccountPanel() {
  return <AdAccountSettings mode="location" />;
}

export function HqAdAccountPanel() {
  return <AdAccountSettings mode="hq" />;
}
