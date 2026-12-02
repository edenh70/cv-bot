'use client';

import { useState } from 'react';
import {
  FileText,
  Download,
  ExternalLink,
  CheckCircle2,
  Archive,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Loader2,
  RefreshCw,
  AlertTriangle,
} from 'lucide-react';
import { CoverLetterPanel } from './CoverLetterPanel';
import type { JobRecord, JobStatus } from '@/lib/types';

interface JobCardProps {
  job: JobRecord;
  onStatusChange: (jobId: string, status: JobStatus) => Promise<void>;
  onJobUpdated?: (updated: JobRecord) => void;
}

function getScoreBadgeClasses(score: number): string {
  if (score >= 8) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300';
  }
  if (score >= 6) {
    return 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-300';
  }
  return 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-300';
}

function formatShortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IL', {
      month: 'short',
      day: 'numeric',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

export function JobCard({
  job,
  onStatusChange,
  onJobUpdated,
}: JobCardProps) {
  const [showChanges, setShowChanges] = useState(true);
  const [busyStatus, setBusyStatus] = useState<JobStatus | null>(null);
  const [retailoring, setRetailoring] = useState(false);
  const [retailorError, setRetailorError] = useState<string | null>(null);
  const [retailorSuccess, setRetailorSuccess] = useState<string | null>(null);

  const isFailedValidation = job.status === 'failed_validation';
  const lang = job.language === 'he' ? 'he' : 'en';
  const cacheBust = encodeURIComponent(job.updated_at || job.created_at);

  async function triggerStatus(status: JobStatus) {
    if (busyStatus || retailoring) return;
    setBusyStatus(status);
    try {
      await onStatusChange(job.id, status);
    } finally {
      setBusyStatus(null);
    }
  }

  async function handleRetailor() {
    if (retailoring || busyStatus) return;
    setRetailoring(true);
    setRetailorError(null);
    setRetailorSuccess(null);

    try {
      const res = await fetch(`/api/jobs/${job.id}/retailor`, {
        method: 'POST',
      });
      const text = await res.text();
      let data: { error?: string; job?: JobRecord } = {};
      try {
        data = text ? (JSON.parse(text) as { error?: string; job?: JobRecord }) : {};
      } catch {
        data = {};
      }

      if (!res.ok) {
        setRetailorError(
          data.error ||
            (res.status === 504
              ? 'Re-tailor timed out on server. Please retry.'
              : `Re-tailor failed (${res.status}).`),
        );
        return;
      }

      if (data.job) {
        onJobUpdated?.(data.job);
        const updatedLang = data.job.language === 'he' ? 'HE' : 'EN';
        setRetailorSuccess(
          `Re-tailored using latest ${updatedLang} template & verified 1-page PDF.`,
        );
        setTimeout(() => setRetailorSuccess(null), 5000);
      }
    } catch {
      setRetailorError('Network error while re-tailoring CV.');
    } finally {
      setRetailoring(false);
    }
  }

  const changeLines = job.changes_made
    .split('\n')
    .map((line) => line.replace(/^[\s\-•*]+/, '').trim())
    .filter(Boolean);

  return (
    <article
      className={`rounded-2xl border bg-white p-4 shadow-sm transition dark:bg-slate-900/90 ${
        isFailedValidation
          ? 'border-rose-300 dark:border-rose-900/70'
          : 'border-slate-200 dark:border-slate-800'
      }`}
    >
      {/* Header: Company, Language Badge, Title & Match Score */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <span className="truncate font-semibold text-[#003366] dark:text-sky-400">
              {job.company}
            </span>
            <span>&middot;</span>
            <span>{formatShortDate(job.created_at)}</span>
            <span
              title={lang === 'he' ? 'Hebrew CV Template' : 'English CV Template'}
              className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                lang === 'he'
                  ? 'bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-300'
                  : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300'
              }`}
            >
              {lang.toUpperCase()}
            </span>
            {job.input_type === 'text' && (
              <span className="inline-flex items-center rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                Pasted Text
              </span>
            )}
            {isFailedValidation && (
              <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                <AlertTriangle className="h-3 w-3" />
                Failed Validation
              </span>
            )}
          </div>
          <h2 className="mt-1 text-base font-bold leading-snug text-slate-900 dark:text-white">
            {job.title}
          </h2>
        </div>

        <div
          className={`shrink-0 rounded-xl border px-2.5 py-1.5 text-center ${getScoreBadgeClasses(job.match_score)}`}
          title="Match Score (1-10)"
        >
          <div className="text-[10px] font-semibold uppercase tracking-wider opacity-80">
            Match
          </div>
          <div className="text-sm font-extrabold leading-none">
            {job.match_score}/10
          </div>
        </div>
      </div>

      {/* Validation Error Banner (blocks CV downloads when > 1 page) */}
      {isFailedValidation && (
        <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <span className="font-bold">Validation Failed:</span>{' '}
            {job.validation_error || 'Exceeded 1 page'}. Downloads are blocked — tap
            &ldquo;Re-tailor&rdquo; to retry with tighter wording.
          </div>
        </div>
      )}

      {/* Hebrew Summary (RTL) */}
      <div
        dir="rtl"
        lang="he"
        className="mt-3 rounded-xl border border-slate-100 bg-slate-50/90 p-3 text-right text-sm leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-200"
      >
        {job.summary_hebrew}
      </div>

      {/* What was tailored in your CV */}
      <div className="mt-3 rounded-xl border border-sky-100 bg-sky-50/50 dark:border-sky-900/40 dark:bg-sky-950/20">
        <button
          type="button"
          onClick={() => setShowChanges((v) => !v)}
          className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-[#003366] dark:text-sky-300"
        >
          <span className="flex items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5" />
            What was tailored in your CV
          </span>
          {showChanges ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>

        {showChanges && (
          <ul className="space-y-1.5 border-t border-sky-100 px-3 py-2.5 text-xs leading-relaxed text-slate-700 dark:border-sky-900/40 dark:text-slate-300">
            {changeLines.map((line, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#003366] dark:bg-sky-400" />
                <span>{line}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Redesigned Tailored CV Actions Area */}
      <div className="mt-3.5 rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="mb-2 flex items-center justify-between px-0.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
          <span>Tailored CV</span>
          <span>
            {lang === 'he' ? 'Hebrew Template (HE)' : 'English Template (EN)'}
          </span>
        </div>

        {!isFailedValidation && (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`/api/cv/${job.id}?format=pdf&inline=1&v=${cacheBust}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-100 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700 ${
                retailoring ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <FileText className="h-4 w-4 shrink-0" />
              <span>Preview PDF</span>
            </a>

            <a
              href={`/api/cv/${job.id}?format=pdf&download=1&v=${cacheBust}`}
              className={`flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#003366] px-3 text-xs font-semibold text-white transition hover:bg-[#004080] active:scale-[0.98] dark:bg-sky-600 dark:hover:bg-sky-500 ${
                retailoring ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>Download PDF</span>
            </a>
          </div>
        )}

        <div className={`${isFailedValidation ? '' : 'mt-2'} grid grid-cols-2 gap-2`}>
          {!isFailedValidation && (
            <a
              href={`/api/cv/${job.id}?format=docx&v=${cacheBust}`}
              className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border border-[#003366]/20 bg-white px-3 text-xs font-semibold text-[#003366] transition hover:bg-sky-50 active:scale-[0.98] dark:border-sky-800/60 dark:bg-slate-900 dark:text-sky-300 dark:hover:bg-sky-950/50 ${
                retailoring ? 'pointer-events-none opacity-50' : ''
              }`}
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span>Download Word (.docx)</span>
            </a>
          )}

          <button
            type="button"
            disabled={retailoring || busyStatus !== null}
            onClick={handleRetailor}
            title="Re-tailor CV using the latest Master CV template"
            className={`flex h-10 items-center justify-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-[#003366] transition hover:bg-sky-100 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950 ${
              isFailedValidation ? 'col-span-2 h-11' : ''
            }`}
          >
            {retailoring ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{retailoring ? 'Re-tailoring...' : 'Re-tailor'}</span>
          </button>
        </div>

        {retailorSuccess && (
          <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{retailorSuccess}</span>
          </div>
        )}

        {retailorError && (
          <div className="mt-2 flex items-start gap-1.5 overflow-hidden rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{retailorError}</span>
          </div>
        )}
      </div>

      {/* Cover Letter & Personal Note Generator (PDF + Copy) */}
      <CoverLetterPanel job={job} onJobUpdated={onJobUpdated} />

      {/* Job Workflow Actions */}
      <div className={`mt-2.5 grid ${job.url ? 'grid-cols-2' : 'grid-cols-1'} gap-2`}>
        {job.url && (
          <a
            href={job.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 active:scale-[0.98] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
          >
            <ExternalLink className="h-4 w-4 shrink-0" />
            <span>Open Job Page</span>
          </a>
        )}

        <div className="flex gap-1.5">
          {!isFailedValidation && (
            <button
              type="button"
              disabled={busyStatus !== null || retailoring}
              onClick={() => triggerStatus('applied')}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 active:scale-[0.98] disabled:opacity-60 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-950"
            >
              {busyStatus === 'applied' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              )}
              <span>Applied</span>
            </button>
          )}

          <button
            type="button"
            disabled={busyStatus !== null || retailoring}
            onClick={() => triggerStatus('archived')}
            title="Archive"
            aria-label="Archive"
            className={`flex h-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 active:scale-[0.98] disabled:opacity-60 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-400 dark:hover:bg-slate-800 ${
              isFailedValidation ? 'flex-1 gap-1.5 px-3 text-xs font-semibold' : 'w-11 shrink-0'
            }`}
          >
            {busyStatus === 'archived' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Archive className="h-4 w-4 shrink-0" />
            )}
            {isFailedValidation && <span>Archive</span>}
          </button>
        </div>
      </div>
    </article>
  );
}
