'use client';

import { useState } from 'react';
import {
  Mail,
  Copy,
  Check,
  FileText,
  Download,
  RefreshCw,
  Loader2,
  ChevronDown,
  ChevronUp,
  AlertTriangle,
} from 'lucide-react';
import type { JobRecord, LetterDocType } from '@/lib/types';

interface CoverLetterPanelProps {
  job: JobRecord;
  onJobUpdated?: (updated: JobRecord) => void;
  compact?: boolean;
}

export function CoverLetterPanel({
  job,
  onJobUpdated,
  compact = false,
}: CoverLetterPanelProps) {
  const [activeType, setActiveType] = useState<LetterDocType>('cover_letter');
  const [expanded, setExpanded] = useState(!compact);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const hasContent = Boolean(
    job.cover_letter_text?.trim() || job.personal_note_text?.trim(),
  );
  const lang = job.language === 'he' ? 'he' : 'en';
  const isRtl = lang === 'he';
  const cacheBust = encodeURIComponent(
    job.cover_letter_updated_at || job.updated_at || job.created_at,
  );

  const activeText =
    activeType === 'cover_letter'
      ? job.cover_letter_text || ''
      : job.personal_note_text || '';

  async function handleGenerate(regenerate: boolean) {
    if (generating) return;
    setGenerating(true);
    setError(null);

    try {
      const res = await fetch(`/api/jobs/${job.id}/cover-letter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ regenerate }),
      });

      const text = await res.text();
      let data: { error?: string; job?: JobRecord } = {};
      try {
        data = text ? (JSON.parse(text) as { error?: string; job?: JobRecord }) : {};
      } catch {
        data = {};
      }

      if (!res.ok) {
        setError(
          data.error ||
            (res.status === 504
              ? 'Request timed out while writing. Please try again.'
              : `Failed to generate (${res.status}).`),
        );
        return;
      }

      if (data.job) {
        onJobUpdated?.(data.job);
        setExpanded(true);
      }
    } catch {
      setError('Network error while generating cover letter.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy() {
    if (!activeText) return;
    try {
      await navigator.clipboard.writeText(activeText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setError('Could not copy to clipboard.');
    }
  }

  if (!hasContent) {
    return (
      <div className="mt-2.5">
        <button
          type="button"
          disabled={generating}
          onClick={() => void handleGenerate(false)}
          className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 active:scale-[0.99] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          {generating ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Writing Cover Letter &amp; Personal Note...</span>
            </>
          ) : (
            <>
              <Mail className="h-3.5 w-3.5 shrink-0 text-[#003366] dark:text-sky-400" />
              <span>Generate Cover Letter &amp; Personal Note</span>
            </>
          )}
        </button>

        {error && (
          <div className="mt-2 flex items-start gap-1.5 overflow-hidden rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2.5 rounded-xl border border-slate-200/80 bg-slate-50/70 dark:border-slate-800 dark:bg-slate-950/50">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between px-3 py-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-200"
      >
        <span className="flex items-center gap-1.5">
          <Mail className="h-3.5 w-3.5 text-[#003366] dark:text-sky-400" />
          <span>Cover Letter &amp; Personal Note</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
              lang === 'he'
                ? 'bg-teal-100 text-teal-800 dark:bg-teal-950/70 dark:text-teal-300'
                : 'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300'
            }`}
          >
            {lang.toUpperCase()}
          </span>
        </span>
        {expanded ? (
          <ChevronUp className="h-4 w-4 text-slate-400" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-400" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-slate-200/80 p-2.5 dark:border-slate-800">
          {/* Segmented Switcher: Cover Letter | Personal Note */}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-900">
            {([
              { key: 'cover_letter' as const, label: 'Cover Letter' },
              { key: 'personal_note' as const, label: 'Personal Note' },
            ]).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => {
                  setActiveType(tab.key);
                  setCopied(false);
                }}
                className={`rounded-md py-1.5 text-[11px] font-semibold transition ${
                  activeType === tab.key
                    ? 'bg-[#003366] text-white shadow-sm dark:bg-sky-600'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Text Preview */}
          <div
            dir={isRtl ? 'rtl' : 'ltr'}
            lang={lang}
            className={`mt-2 max-h-60 overflow-y-auto whitespace-pre-line rounded-lg border border-slate-200/80 bg-white p-3 text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 ${
              isRtl ? 'text-right' : 'text-left'
            }`}
          >
            {activeText}
          </div>

          {/* Copy + PDF Preview/Download + Regenerate Actions */}
          <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="flex h-9 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-emerald-700 dark:text-emerald-300">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Text</span>
                </>
              )}
            </button>

            <a
              href={`/api/jobs/${job.id}/cover-letter/pdf?type=${activeType}&inline=1&v=${cacheBust}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex h-9 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Preview PDF</span>
            </a>

            <a
              href={`/api/jobs/${job.id}/cover-letter/pdf?type=${activeType}&download=1&v=${cacheBust}`}
              className="flex h-9 items-center justify-center gap-1 rounded-lg bg-[#003366] px-2 text-[11px] font-semibold text-white transition hover:bg-[#004080] dark:bg-sky-600 dark:hover:bg-sky-500"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Download PDF</span>
            </a>

            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate(true)}
              className="flex h-9 items-center justify-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2 text-[11px] font-semibold text-[#003366] transition hover:bg-sky-100 disabled:opacity-60 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300 dark:hover:bg-sky-950"
            >
              <RefreshCw className={`h-3 w-3 ${generating ? 'animate-spin' : ''}`} />
              <span>{generating ? 'Writing...' : 'Regenerate'}</span>
            </button>
          </div>

          {error && (
            <div className="mt-2 flex items-start gap-1.5 overflow-hidden rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1 break-words">{error}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
