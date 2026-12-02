'use client';

import { useEffect, useState } from 'react';
import {
  Upload,
  FileText,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Link2,
  ExternalLink,
  FileCheck2,
  Cloud,
} from 'lucide-react';
import type { CvLanguage, MasterCvSlotsMap } from '@/lib/types';

interface MasterCvCardProps {
  slots: MasterCvSlotsMap | null;
  serviceAccountEmail: string | null;
  onUpdated: (payload: {
    templates: MasterCvSlotsMap;
    serviceAccountEmail: string | null;
    message?: string;
  }) => void;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('en-IL', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function MasterCvCard({
  slots,
  serviceAccountEmail,
  onUpdated,
}: MasterCvCardProps) {
  const [activeLang, setActiveLang] = useState<CvLanguage>('en');
  const [googleDocInput, setGoogleDocInput] = useState('');
  const [showGoogleDocForm, setShowGoogleDocForm] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [linkingDoc, setLinkingDoc] = useState(false);
  const [syncingDoc, setSyncingDoc] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [showParsed, setShowParsed] = useState(false);

  const activeSlot = slots?.[activeLang] ?? null;
  const profile = activeSlot?.profile ?? null;
  const template = activeSlot?.template ?? null;
  const isConfigured = Boolean(activeSlot?.configured);
  const isGoogleDoc = activeSlot?.sourceType === 'google_doc';
  const busy = uploading || linkingDoc || syncingDoc || clearing;

  useEffect(() => {
    setGoogleDocInput(profile?.google_doc_url ?? '');
    setShowGoogleDocForm(activeSlot?.sourceType === 'google_doc');
    setError(null);
    setSuccessMsg(null);
  }, [activeLang, activeSlot?.sourceType, profile?.google_doc_url]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;

    setUploading(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const formData = new FormData();
      formData.append('language', activeLang);
      formData.append('file', file);

      const res = await fetch('/api/master-cv', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error || `Failed to upload ${activeLang.toUpperCase()} CV.`);
        return;
      }

      const pageMsg =
        typeof data.pageCount === 'number'
          ? `${data.pageCount}-page PDF verified, `
          : '';
      const msg = `Saved ${activeLang.toUpperCase()} template "${file.name}" (${pageMsg}exact Word formatting preserved).`;
      setSuccessMsg(msg);
      if (data.templates) {
        onUpdated({
          templates: data.templates as MasterCvSlotsMap,
          serviceAccountEmail: data.serviceAccountEmail ?? serviceAccountEmail,
          message: msg,
        });
      }
    } catch {
      setError('Network error while uploading CV.');
    } finally {
      setUploading(false);
    }
  }

  async function handleLinkGoogleDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!googleDocInput.trim() || busy) return;

    setLinkingDoc(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/master-cv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'link_google_doc',
          language: activeLang,
          googleDocUrl: googleDocInput.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error || 'Failed to link Google Doc.');
        return;
      }

      const pageMsg =
        typeof data.pageCount === 'number'
          ? ` (${data.pageCount}-page PDF verified)`
          : '';
      const msg = `Linked & synced ${activeLang.toUpperCase()} Google Doc${pageMsg}. Edits in Drive will sync automatically.`;
      setSuccessMsg(msg);
      if (data.templates) {
        onUpdated({
          templates: data.templates as MasterCvSlotsMap,
          serviceAccountEmail: data.serviceAccountEmail ?? serviceAccountEmail,
          message: msg,
        });
      }
    } catch {
      setError('Network error while linking Google Doc.');
    } finally {
      setLinkingDoc(false);
    }
  }

  async function handleSyncNow() {
    if (busy || !isGoogleDoc) return;

    setSyncingDoc(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch('/api/master-cv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'sync_google_doc',
          language: activeLang,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error || 'Failed to sync Google Doc.');
        return;
      }

      const msg = data.changed
        ? `Pulled updated ${activeLang.toUpperCase()} Google Doc from Drive.`
        : `${activeLang.toUpperCase()} Google Doc is already up to date.`;
      setSuccessMsg(msg);
      if (data.templates) {
        onUpdated({
          templates: data.templates as MasterCvSlotsMap,
          serviceAccountEmail: data.serviceAccountEmail ?? serviceAccountEmail,
          message: msg,
        });
      }
    } catch {
      setError('Network error while syncing Google Doc.');
    } finally {
      setSyncingDoc(false);
    }
  }

  async function handleClearSlot() {
    if (busy || !isConfigured) return;
    setClearing(true);
    setError(null);
    setSuccessMsg(null);

    try {
      const res = await fetch(`/api/master-cv?language=${activeLang}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Failed to clear CV template.');
        return;
      }
      const msg = `Cleared ${activeLang.toUpperCase()} Master CV template.`;
      setSuccessMsg(msg);
      setGoogleDocInput('');
      setShowGoogleDocForm(false);
      if (data.templates) {
        onUpdated({
          templates: data.templates as MasterCvSlotsMap,
          serviceAccountEmail: data.serviceAccountEmail ?? serviceAccountEmail,
          message: msg,
        });
      }
    } catch {
      setError('Network error while clearing CV template.');
    } finally {
      setClearing(false);
    }
  }

  const enReady = Boolean(slots?.en?.configured);
  const heReady = Boolean(slots?.he?.configured);
  const roleCount = template?.experience?.length ?? 0;
  const toolboxCount = template?.toolbox?.length ?? 0;
  const cacheBust = encodeURIComponent(
    profile?.last_synced_at || profile?.updated_at || 'v1',
  );
  const timestampLabel = isGoogleDoc
    ? profile?.last_synced_at
      ? `Synced ${formatTimestamp(profile.last_synced_at)}`
      : ''
    : profile?.updated_at
      ? `Updated ${formatTimestamp(profile.updated_at)}`
      : '';

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      {/* Header + Bilingual Language Slot Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Master CV Templates
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            English jobs use EN · Hebrew jobs use HE automatically
          </p>
        </div>

        <div className="flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-700 dark:bg-slate-950">
          {([
            { lang: 'en' as const, label: 'English (EN)', ready: enReady },
            { lang: 'he' as const, label: 'Hebrew (HE)', ready: heReady },
          ]).map((tab) => (
            <button
              key={tab.lang}
              type="button"
              onClick={() => setActiveLang(tab.lang)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                activeLang === tab.lang
                  ? 'bg-white text-[#003366] shadow-sm dark:bg-slate-800 dark:text-sky-300'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  tab.ready ? 'bg-emerald-500' : 'bg-amber-400'
                }`}
              />
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* TOP: Large & Prominent Active Document Focal Card */}
      <div
        className={`mt-3.5 rounded-2xl border p-4 transition ${
          isConfigured
            ? 'border-slate-200 bg-gradient-to-br from-slate-50 to-white dark:border-slate-700/80 dark:from-slate-950/80 dark:to-slate-900'
            : 'border-dashed border-amber-300 bg-amber-50/40 dark:border-amber-800/60 dark:bg-amber-950/20'
        }`}
      >
        <div className="flex items-start gap-3">
          <div
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${
              isConfigured
                ? isGoogleDoc
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-[#003366]/10 text-[#003366] dark:bg-sky-950/70 dark:text-sky-300'
                : 'bg-amber-100 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300'
            }`}
          >
            {isGoogleDoc ? (
              <Cloud className="h-6 w-6" />
            ) : (
              <FileCheck2 className="h-6 w-6" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  isConfigured
                    ? isGoogleDoc
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300'
                      : 'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300'
                    : 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                }`}
              >
                {isConfigured
                  ? isGoogleDoc
                    ? `${activeLang.toUpperCase()} · Google Doc Live Sync`
                    : `${activeLang.toUpperCase()} · Uploaded .docx`
                  : `${activeLang.toUpperCase()} · Not Configured`}
              </span>
              {timestampLabel && (
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {timestampLabel}
                </span>
              )}
            </div>

            <h3 className="mt-1 truncate text-base font-bold text-slate-900 dark:text-white">
              {isConfigured && profile
                ? profile.filename
                : activeLang === 'he'
                  ? 'No Hebrew CV template active yet'
                  : 'No English CV template active yet'}
            </h3>

            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {isConfigured && profile
                ? `${roleCount} experience roles · ${toolboxCount} skill groups · 1-page layout locked`
                : activeLang === 'he'
                  ? 'Choose an option below to upload a Hebrew .docx or link a live Google Doc.'
                  : 'Choose an option below to upload an English .docx or link a live Google Doc.'}
            </p>
          </div>
        </div>

        {/* Active Document Quick Actions */}
        {isConfigured && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-3 dark:border-slate-800">
            <a
              href={`/api/master-cv/preview?language=${activeLang}&v=${cacheBust}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Preview PDF</span>
            </a>

            {isGoogleDoc && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSyncNow}
                  className="flex h-9 items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300 dark:hover:bg-emerald-950"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingDoc ? 'animate-spin' : ''}`} />
                  <span>{syncingDoc ? 'Syncing...' : 'Sync Now'}</span>
                </button>

                {profile?.google_doc_url && (
                  <a
                    href={profile.google_doc_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-[#003366] transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-sky-300 dark:hover:bg-slate-700"
                  >
                    <span>Open Doc</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleClearSlot}
              title={`Remove ${activeLang.toUpperCase()} template`}
              aria-label={`Remove ${activeLang.toUpperCase()} template`}
              className="ml-auto flex h-9 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
            >
              {clearing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash2 className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Remove</span>
            </button>
          </div>
        )}
      </div>

      {/* BOTTOM: Compact Side-by-Side 2-Column Input Options */}
      <div className="mt-3 grid grid-cols-2 gap-2.5">
        {/* Left: Upload .docx File */}
        <label
          className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50/90 px-3 py-3 text-center transition hover:border-[#003366]/40 hover:bg-sky-50/50 active:scale-[0.99] dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-sky-500/50 dark:hover:bg-sky-950/30 ${
            busy ? 'pointer-events-none opacity-60' : ''
          }`}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#003366] text-white dark:bg-sky-600">
            {uploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
          </div>
          <span className="mt-1.5 text-xs font-bold text-slate-900 dark:text-white">
            {uploading ? 'Uploading...' : 'Upload .docx File'}
          </span>
          <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            {activeLang.toUpperCase()} Word template
          </span>
          <input
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            disabled={busy}
            onChange={handleFileChange}
            className="hidden"
          />
        </label>

        {/* Right: Link Google Doc */}
        <button
          type="button"
          disabled={busy}
          onClick={() => setShowGoogleDocForm((v) => !v)}
          className={`flex flex-col items-center justify-center rounded-xl border px-3 py-3 text-center transition active:scale-[0.99] disabled:opacity-60 ${
            showGoogleDocForm || isGoogleDoc
              ? 'border-emerald-300 bg-emerald-50/60 dark:border-emerald-800/70 dark:bg-emerald-950/30'
              : 'border-slate-200 bg-slate-50/90 hover:border-emerald-300 hover:bg-emerald-50/40 dark:border-slate-700 dark:bg-slate-950/60 dark:hover:border-emerald-800/70 dark:hover:bg-emerald-950/20'
          }`}
        >
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-white">
            {linkingDoc ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Link2 className="h-4 w-4" />
            )}
          </div>
          <span className="mt-1.5 text-xs font-bold text-slate-900 dark:text-white">
            {isGoogleDoc ? 'Linked Google Doc' : 'Link Google Doc'}
          </span>
          <span className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
            Live Drive auto-sync
          </span>
        </button>
      </div>

      {/* Compact Inline Google Doc Link Drawer */}
      {showGoogleDocForm && (
        <form
          onSubmit={handleLinkGoogleDoc}
          className="mt-2.5 space-y-2 rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 dark:border-emerald-900/50 dark:bg-emerald-950/20"
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={googleDocInput}
              onChange={(e) => setGoogleDocInput(e.target.value)}
              placeholder={`Paste ${activeLang.toUpperCase()} Google Doc URL or Doc ID...`}
              disabled={busy}
              className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 outline-none transition focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/15 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-emerald-500"
            />
            <button
              type="submit"
              disabled={busy || !googleDocInput.trim()}
              className="flex h-10 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
            >
              {linkingDoc ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Linking...</span>
                </>
              ) : (
                <span>{isGoogleDoc ? 'Update & Sync' : 'Link & Sync'}</span>
              )}
            </button>
          </div>

          <p className="text-[11px] leading-snug text-slate-600 dark:text-slate-400">
            {serviceAccountEmail ? (
              <>
                Share your Doc with{' '}
                <code className="rounded bg-slate-200/70 px-1 py-0.5 text-[10px] dark:bg-slate-800">
                  {serviceAccountEmail}
                </code>{' '}
                (Viewer) or set General access to &ldquo;Anyone with the link&rdquo; (Viewer).
              </>
            ) : (
              <>
                In Google Docs: Share &rarr; General access &rarr; &ldquo;Anyone with the link&rdquo; (Viewer). Edits sync automatically on tailor &amp; re-tailor.
              </>
            )}
          </p>
        </form>
      )}

      {successMsg && (
        <div className="mt-2.5 flex items-start gap-2 overflow-hidden rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="mt-2.5 flex items-start gap-2 overflow-hidden rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 break-words">{error}</span>
        </div>
      )}

      {template && (
        <div className="mt-3 rounded-xl border border-slate-100 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
          <button
            type="button"
            onClick={() => setShowParsed((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-300"
          >
            <span>
              Inspect Parsed {activeLang.toUpperCase()} Template ({roleCount} roles)
            </span>
            {showParsed ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {showParsed && (
            <div
              dir={activeLang === 'he' ? 'rtl' : 'ltr'}
              lang={activeLang}
              className={`space-y-2 border-t border-slate-100 p-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300 ${
                activeLang === 'he' ? 'text-right' : 'text-left'
              }`}
            >
              {template.summary && (
                <div>
                  <span className="font-bold text-slate-800 dark:text-white">Summary: </span>
                  {template.summary}
                </div>
              )}
              <div>
                <div className="font-bold text-slate-800 dark:text-white">Experience:</div>
                <ul className="mt-1 space-y-1">
                  {template.experience.map((exp, i) => (
                    <li key={i}>
                      <span className="font-semibold">{exp.role}</span> — {exp.company} (
                      {exp.period}) &middot; {exp.bullets.length} bullets
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <div className="font-bold text-slate-800 dark:text-white">Skills:</div>
                <ul className="mt-1 space-y-0.5">
                  {template.toolbox.map((tb, i) => (
                    <li key={i}>
                      <span className="font-semibold">{tb.category}:</span> {tb.items}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
