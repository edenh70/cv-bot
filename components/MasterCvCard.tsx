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
} from 'lucide-react';
import type {
  CvLanguage,
  MasterCvSlotsMap,
} from '@/lib/types';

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
    setError(null);
    setSuccessMsg(null);
  }, [activeLang, profile?.google_doc_url]);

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

  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900/90">
      {/* Header + Bilingual Slot Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Bilingual Master CV Templates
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

      {/* Active Slot Status */}
      <div className="mt-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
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

            {isGoogleDoc && profile?.last_synced_at && (
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Synced {formatTimestamp(profile.last_synced_at)}
              </span>
            )}
          </div>

          {isConfigured && (
            <div className="flex items-center gap-1.5">
              <a
                href={`/api/master-cv/preview?language=${activeLang}&v=${cacheBust}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Preview PDF</span>
              </a>

              <button
                type="button"
                disabled={busy}
                onClick={handleClearSlot}
                title={`Clear ${activeLang.toUpperCase()} template`}
                aria-label={`Clear ${activeLang.toUpperCase()} template`}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
              >
                {clearing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash2 className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          )}
        </div>

        <p className="mt-1.5 text-xs text-slate-600 dark:text-slate-300">
          {isConfigured && profile
            ? `${profile.filename} · ${roleCount} roles · ${toolboxCount} skill groups`
            : activeLang === 'he'
              ? 'Upload your Hebrew .docx CV or link a Hebrew Google Doc to tailor Israeli Hebrew job postings.'
              : 'Upload your English .docx CV or link an English Google Doc to tailor English job postings.'}
        </p>

        {/* Option A: Upload .docx */}
        <div className="mt-3">
          <label
            className={`flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#003366] px-3.5 text-xs font-semibold text-white transition hover:bg-[#004080] active:scale-[0.99] dark:bg-sky-600 dark:hover:bg-sky-500 ${
              busy ? 'pointer-events-none opacity-60' : ''
            }`}
          >
            {uploading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Parsing {activeLang.toUpperCase()} .docx &amp; Checking 1-Page PDF...</span>
              </>
            ) : (
              <>
                <Upload className="h-4 w-4 shrink-0" />
                <span>
                  Option A: {isConfigured ? `Replace ${activeLang.toUpperCase()} (.docx)` : `Upload ${activeLang.toUpperCase()} CV (.docx)`}
                </span>
              </>
            )}
            <input
              type="file"
              accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              disabled={busy}
              onChange={handleFileChange}
              className="hidden"
            />
          </label>
        </div>

        {/* Option B: Link Google Doc (Live Sync) */}
        <form onSubmit={handleLinkGoogleDoc} className="mt-3 space-y-2 border-t border-slate-200/80 pt-3 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
            <span className="flex items-center gap-1.5">
              <Link2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              Option B: Link Google Doc (Live Sync)
            </span>
            {isGoogleDoc && profile?.google_doc_url && (
              <a
                href={profile.google_doc_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#003366] hover:underline dark:text-sky-400"
              >
                <span>Open Doc</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              value={googleDocInput}
              onChange={(e) => setGoogleDocInput(e.target.value)}
              placeholder={`Paste ${activeLang.toUpperCase()} Google Doc URL or Doc ID...`}
              disabled={busy}
              className="h-10 flex-1 rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 outline-none transition focus:border-[#003366] focus:ring-2 focus:ring-[#003366]/15 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-white dark:focus:border-sky-500"
            />
            <div className="flex gap-1.5">
              <button
                type="submit"
                disabled={busy || !googleDocInput.trim()}
                className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-600 bg-emerald-600 px-3 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50 sm:flex-none"
              >
                {linkingDoc ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Linking...</span>
                  </>
                ) : (
                  <span>{isGoogleDoc ? 'Update Link' : 'Link & Sync'}</span>
                )}
              </button>

              {isGoogleDoc && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSyncNow}
                  className="flex h-10 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${syncingDoc ? 'animate-spin' : ''}`} />
                  <span>{syncingDoc ? 'Syncing...' : 'Sync Now'}</span>
                </button>
              )}
            </div>
          </div>

          <p className="text-[11px] leading-snug text-slate-500 dark:text-slate-400">
            {serviceAccountEmail ? (
              <>
                Share your Google Doc with <code className="rounded bg-slate-200/70 px-1 py-0.5 text-[10px] dark:bg-slate-800">{serviceAccountEmail}</code> (Viewer) or set General access to &ldquo;Anyone with the link&rdquo; (Viewer).
              </>
            ) : (
              <>
                In Google Docs: Share &rarr; General access &rarr; &ldquo;Anyone with the link&rdquo; (Viewer). Edits sync automatically during tailoring &amp; re-tailoring.
              </>
            )}
          </p>
        </form>
      </div>

      {successMsg && (
        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/30 dark:text-emerald-300">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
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
