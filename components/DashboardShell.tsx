'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Briefcase,
  PlusCircle,
  CheckSquare,
  Sun,
  Moon,
  LogOut,
  RefreshCw,
  Loader2,
  Inbox,
  Sparkles,
  AlertCircle,
  X,
} from 'lucide-react';
import { JobCard } from './JobCard';
import { QuickAddAndSourcesTab } from './QuickAddAndSourcesTab';
import { AppliedHistoryTab } from './AppliedHistoryTab';
import { ScanReportBox, mergeScanSummaries } from './ScanReportBox';
import { DEFAULT_GOOGLE_SHEET_URL } from '@/lib/google-sheet';
import type {
  JobRecord,
  JobStatus,
  MasterCvSlotsMap,
  ResetOpenJobsResult,
  ScanResultSummary,
  SourceRecord,
} from '@/lib/types';

type TabKey = 'feed' | 'sources' | 'applied';

interface ToastState {
  message: string;
  undoJobId?: string;
}

export function DashboardShell() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabKey>('feed');
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [sources, setSources] = useState<SourceRecord[]>([]);
  const [sheetUrl, setSheetUrl] = useState<string>(DEFAULT_GOOGLE_SHEET_URL);
  const [masterSlots, setMasterSlots] = useState<MasterCvSlotsMap | null>(null);
  const [serviceAccountEmail, setServiceAccountEmail] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [darkMode, setDarkMode] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  // Open jobs liveness check + rebuild state
  const [resettingOpen, setResettingOpen] = useState(false);
  const [resetSummary, setResetSummary] = useState<ResetOpenJobsResult | null>(null);
  const [resetError, setResetError] = useState<string | null>(null);

  // On-demand Agent Scan Prompt state (Daily Feed)
  const [scanPrompt, setScanPrompt] = useState('');
  const [maxJobs, setMaxJobs] = useState<3 | 5>(3);
  const [scanningFeed, setScanningFeed] = useState(false);
  const [feedScanSummary, setFeedScanSummary] = useState<ScanResultSummary | null>(null);
  const [feedScanError, setFeedScanError] = useState<string | null>(null);

  useEffect(() => {
    setDarkMode(document.documentElement.classList.contains('dark'));
  }, []);

  const showToast = useCallback((message: string, undoJobId?: string) => {
    setToast({ message, undoJobId });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (isManualRefresh) setRefreshing(true);
    try {
      const [jobsRes, sourcesRes, masterRes] = await Promise.all([
        fetch('/api/jobs', { cache: 'no-store' }),
        fetch('/api/sources', { cache: 'no-store' }),
        fetch('/api/master-cv', { cache: 'no-store' }),
      ]);

      if (jobsRes.status === 401 || sourcesRes.status === 401) {
        router.refresh();
        return;
      }

      if (jobsRes.ok) {
        const jobsData = await jobsRes.json();
        setJobs(jobsData.jobs ?? []);
      }
      if (sourcesRes.ok) {
        const sourcesData = await sourcesRes.json();
        setSources(sourcesData.sources ?? []);
        if (sourcesData.sheetUrl) {
          setSheetUrl(sourcesData.sheetUrl);
        }
      }
      if (masterRes.ok) {
        const masterData = await masterRes.json();
        setMasterSlots(masterData.templates ?? null);
        setServiceAccountEmail(masterData.serviceAccountEmail ?? null);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [router]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function toggleTheme() {
    const nextDark = !darkMode;
    setDarkMode(nextDark);
    if (nextDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('cv-bot-theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('cv-bot-theme', 'light');
    }
  }

  async function handleLogout() {
    await fetch('/api/auth', { method: 'DELETE' });
    router.refresh();
  }

  async function handleStatusChange(jobId: string, newStatus: JobStatus) {
    const previousJob = jobs.find((j) => j.id === jobId);
    const res = await fetch(`/api/jobs/${jobId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus }),
    });

    if (!res.ok) {
      showToast('Failed to update job status.');
      return;
    }

    const { job: updated } = (await res.json()) as { job: JobRecord };
    setJobs((prev) => prev.map((j) => (j.id === jobId ? updated : j)));

    if (newStatus === 'applied') {
      showToast(`Marked ${updated.company} as Applied`);
    } else if (newStatus === 'archived' && previousJob) {
      showToast(`Archived ${updated.company}`, jobId);
    } else if (newStatus === 'pending_review') {
      showToast(`Restored ${updated.company} to Daily Feed`);
    }
  }

  function handleJobAnalyzed(job: JobRecord, alreadyExisted: boolean) {
    setJobs((prev) => {
      const exists = prev.some((j) => j.id === job.id);
      if (exists) {
        return prev.map((j) => (j.id === job.id ? job : j));
      }
      return [job, ...prev];
    });
    showToast(
      alreadyExisted
        ? `${job.company} was already analyzed`
        : `Tailored CV ready for ${job.company}`,
    );
  }

  function handleScanComplete(summary: ScanResultSummary) {
    if (summary.jobs.length > 0) {
      setJobs((prev) => {
        const map = new Map(prev.map((j) => [j.id, j]));
        for (const newJob of summary.jobs) {
          map.set(newJob.id, newJob);
        }
        return Array.from(map.values()).sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        );
      });
    }
    showToast(
      summary.jobsAdded > 0
        ? `Added ${summary.jobsAdded} new matched role${summary.jobsAdded === 1 ? '' : 's'}`
        : 'Scan finished — no new matches found',
    );
  }

  async function handlePromptScan(e: React.FormEvent) {
    e.preventDefault();
    if (scanningFeed) return;

    setScanningFeed(true);
    setFeedScanError(null);
    setFeedScanSummary(null);

    try {
      const excludeIds: string[] = [];
      let merged: ScanResultSummary | null = null;

      for (let round = 0; round < 4; round++) {
        const res = await fetch('/api/cron/scan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: scanPrompt.trim() || undefined,
            maxJobs,
            maxSources: 12,
            excludeSourceIds: excludeIds.length > 0 ? excludeIds : undefined,
            keepSearchingUntilMatch: true,
          }),
        });
        const data = await res.json().catch(() => ({}));

        if (!res.ok) {
          setFeedScanError(data.error || 'Agent scan failed.');
          break;
        }

        const chunk = data as ScanResultSummary;
        merged = mergeScanSummaries(merged, chunk);
        setFeedScanSummary(merged);

        for (const s of chunk.scannedSources ?? []) {
          if (!excludeIds.includes(s.sourceId)) {
            excludeIds.push(s.sourceId);
          }
        }

        const foundAny = merged.jobsAdded > 0 || merged.candidatesFound > 0;
        const exhausted =
          !chunk.hasMoreSources || (chunk.scannedSources?.length ?? 0) === 0;
        if (foundAny || exhausted) {
          break;
        }
      }

      if (merged) {
        handleScanComplete(merged);
      }
    } catch {
      setFeedScanError('Network error while running agent scan.');
    } finally {
      setScanningFeed(false);
    }
  }

  const pendingJobs = jobs.filter(
    (j) => j.status === 'pending_review' || j.status === 'failed_validation',
  );
  const failedCount = pendingJobs.filter(
    (j) => j.status === 'failed_validation',
  ).length;
  const readyCount = pendingJobs.length - failedCount;
  const appliedJobs = jobs
    .filter((j) => j.status === 'applied')
    .sort((a, b) => {
      const dateA = new Date(a.applied_at || a.created_at).getTime();
      const dateB = new Date(b.applied_at || b.created_at).getTime();
      return dateB - dateA;
    });

  const enConfigured = Boolean(masterSlots?.en?.configured);
  const heConfigured = Boolean(masterSlots?.he?.configured);
  const missingTemplatesLabel =
    !enConfigured && !heConfigured
      ? 'English (EN) & Hebrew (HE) CV templates'
      : !heConfigured
        ? 'Hebrew (HE) CV template'
        : !enConfigured
          ? 'English (EN) CV template'
          : null;

  async function handleResetOpenJobs() {
    if (resettingOpen || pendingJobs.length === 0) return;
    setResettingOpen(true);
    setResetError(null);
    setResetSummary(null);

    try {
      let targetIds: string[] | undefined = pendingJobs.map((j) => j.id);
      let aggregated: ResetOpenJobsResult | null = null;

      for (let round = 0; round < 20; round++) {
        const res = await fetch('/api/jobs/reset-open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobIds: targetIds,
            batchSize: 3,
          }),
        });

        const chunk = (await res.json().catch(() => null)) as
          | (ResetOpenJobsResult & { error?: string })
          | null;

        if (!res.ok || !chunk) {
          setResetError(chunk?.error || `Failed to reset open jobs (${res.status}).`);
          break;
        }

        if (chunk.updatedJobs?.length) {
          const updatedMap = new Map(chunk.updatedJobs.map((u) => [u.id, u]));
          setJobs((prev) => prev.map((j) => updatedMap.get(j.id) ?? j));
        }

        aggregated = aggregated
          ? {
              totalOpen: aggregated.totalOpen,
              processed: aggregated.processed + chunk.processed,
              remainingJobIds: chunk.remainingJobIds,
              archived: [...aggregated.archived, ...chunk.archived],
              rebuilt: [...aggregated.rebuilt, ...chunk.rebuilt],
              skippedMissingTemplate: [
                ...aggregated.skippedMissingTemplate,
                ...chunk.skippedMissingTemplate,
              ],
              errors: [...aggregated.errors, ...chunk.errors],
              updatedJobs: [...aggregated.updatedJobs, ...chunk.updatedJobs],
            }
          : chunk;

        setResetSummary(aggregated);

        if (!chunk.remainingJobIds || chunk.remainingJobIds.length === 0) {
          break;
        }
        targetIds = chunk.remainingJobIds;
      }

      if (aggregated) {
        showToast(
          `Checked ${aggregated.processed}: ${aggregated.rebuilt.length} rebuilt, ${aggregated.archived.length} archived`,
        );
      }
    } catch {
      setResetError('Network error while checking and rebuilding open jobs.');
    } finally {
      setResettingOpen(false);
    }
  }

  return (
    <div className="min-h-dvh pb-24">
      {/* Sticky Top App Bar */}
      <header className="safe-pt sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md dark:border-slate-800/80 dark:bg-[#0b1120]/90">
        <div className="mx-auto flex h-14 max-w-2xl items-center justify-between px-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#003366] text-xs font-extrabold text-white shadow-sm">
              EH
            </div>
            <div>
              <h1 className="text-sm font-bold leading-tight text-slate-900 dark:text-white">
                CV Bot
              </h1>
              <p className="text-[11px] leading-tight text-slate-500 dark:text-slate-400">
                Data Analyst Hunter
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadData(true)}
              disabled={refreshing}
              aria-label="Refresh jobs"
              title="Refresh"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <RefreshCw
                className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`}
              />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              title="Toggle theme"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {darkMode ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              aria-label="Sign out"
              title="Sign out"
              className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-600 transition hover:bg-rose-50 hover:text-rose-600 dark:text-slate-300 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-2xl px-4 pt-4">
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-slate-500 dark:text-slate-400">
            <Loader2 className="h-7 w-7 animate-spin text-[#003366] dark:text-sky-400" />
            <p className="mt-3 text-xs font-medium">Loading your pipeline...</p>
          </div>
        ) : (
          <>
            {activeTab === 'feed' && (
              <div className="space-y-4">
                {/* Interactive Agent Scan Prompt Card */}
                <form
                  onSubmit={handlePromptScan}
                  className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900/90"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#003366] dark:text-sky-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Ask Agent to Scan &amp; Prepare CVs</span>
                    </div>
                    <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-950">
                      {([3, 5] as const).map((count) => (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setMaxJobs(count)}
                          className={`rounded-md px-2 py-0.5 transition ${
                            maxJobs === count
                              ? 'bg-[#003366] text-white dark:bg-sky-600'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {count} CVs
                        </button>
                      ))}
                    </div>
                  </div>

                  <input
                    type="text"
                    value={scanPrompt}
                    onChange={(e) => setScanPrompt(e.target.value)}
                    placeholder="Optional focus: e.g. 'Similarweb, Gong' or 'Product Analyst Tel Aviv'..."
                    className="h-11 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none transition focus:border-[#003366] focus:bg-white focus:ring-2 focus:ring-[#003366]/15 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:focus:border-sky-500 dark:focus:bg-slate-900"
                  />

                  <button
                    type="submit"
                    disabled={scanningFeed}
                    className="mt-2.5 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#003366] px-4 text-xs font-semibold text-white shadow-sm transition hover:bg-[#004080] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-sky-600 dark:hover:bg-sky-500"
                  >
                    {scanningFeed ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Syncing Sheet, Crawling Pages &amp; Tailoring CVs...
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        Scan Sources &amp; Prepare CVs
                      </>
                    )}
                  </button>

                  {feedScanError && (
                    <div className="mt-2.5 flex items-start gap-2 overflow-hidden rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1 break-words">{feedScanError}</span>
                    </div>
                  )}

                  {feedScanSummary && <ScanReportBox summary={feedScanSummary} />}
                </form>

                {masterSlots && missingTemplatesLabel && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('sources')}
                    className="flex w-full items-center justify-between rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-left text-xs font-medium text-amber-800 transition hover:bg-amber-100 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-300"
                  >
                    <span>
                      Missing {missingTemplatesLabel}. Upload a .docx or link a Google Doc for bilingual tailoring.
                    </span>
                    <span className="ml-2 shrink-0 font-bold underline">Configure &rarr;</span>
                  </button>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Pending Review ({readyCount}
                    {failedCount > 0 ? ` · ${failedCount} Blocked` : ''})
                  </h2>
                  <div className="flex items-center gap-2.5">
                    {pendingJobs.length > 0 && (
                      <button
                        type="button"
                        disabled={resettingOpen}
                        onClick={handleResetOpenJobs}
                        title="Check job URLs for closed postings and rebuild live CVs"
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <RefreshCw
                          className={`h-3 w-3 ${resettingOpen ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {resettingOpen ? 'Rebuilding...' : 'Check & Rebuild All'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActiveTab('sources')}
                      className="text-xs font-semibold text-[#003366] hover:underline dark:text-sky-400"
                    >
                      + Paste URL / Sources
                    </button>
                  </div>
                </div>

                {resetError && (
                  <div className="flex items-start gap-2 overflow-hidden rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0 flex-1 break-words">{resetError}</span>
                  </div>
                )}

                {resetSummary && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/80 p-3 text-xs text-slate-700 dark:border-sky-800/60 dark:bg-sky-950/30 dark:text-slate-200">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[#003366] dark:text-sky-300">
                        Open Jobs Check &amp; Rebuild ({resetSummary.processed}/{resetSummary.totalOpen})
                      </span>
                      <button
                        type="button"
                        onClick={() => setResetSummary(null)}
                        aria-label="Dismiss reset summary"
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Rebuilt: {resetSummary.rebuilt.length}
                      </span>
                      <span className="font-semibold text-amber-700 dark:text-amber-300">
                        Archived (Closed): {resetSummary.archived.length}
                      </span>
                      {resetSummary.skippedMissingTemplate.length > 0 && (
                        <span className="font-semibold text-rose-700 dark:text-rose-300">
                          Skipped (Missing Template): {resetSummary.skippedMissingTemplate.length}
                        </span>
                      )}
                      {resetSummary.errors.length > 0 && (
                        <span className="font-semibold text-rose-700 dark:text-rose-300">
                          Errors: {resetSummary.errors.length}
                        </span>
                      )}
                    </div>
                    {resetSummary.skippedMissingTemplate.length > 0 && (
                      <p className="mt-1.5 text-[11px] text-rose-700 dark:text-rose-300">
                        Configure the missing template in Add &amp; Sources, then run Check &amp; Rebuild All again.
                      </p>
                    )}
                  </div>
                )}

                {pendingJobs.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center dark:border-slate-800 dark:bg-slate-900/50">
                    <Inbox className="mx-auto h-9 w-9 text-slate-400 dark:text-slate-600" />
                    <h3 className="mt-3 text-sm font-bold text-slate-800 dark:text-slate-200">
                      Feed is clear
                    </h3>
                    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                      New Data Analyst matches appear here every morning at 08:00 AM, or you can paste any job URL right now.
                    </p>
                    <button
                      type="button"
                      onClick={() => setActiveTab('sources')}
                      className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-xl bg-[#003366] px-4 text-xs font-semibold text-white dark:bg-sky-600"
                    >
                      <PlusCircle className="h-4 w-4" />
                      Add Job URL or Scan Sources
                    </button>
                  </div>
                ) : (
                  pendingJobs.map((job) => (
                    <JobCard
                      key={job.id}
                      job={job}
                      onStatusChange={handleStatusChange}
                      onJobUpdated={(updatedJob) => {
                        setJobs((prev) =>
                          prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)),
                        );
                      }}
                    />
                  ))
                )}
              </div>
            )}

            {activeTab === 'sources' && (
              <QuickAddAndSourcesTab
                jobs={jobs}
                sources={sources}
                sheetUrl={sheetUrl}
                masterSlots={masterSlots}
                serviceAccountEmail={serviceAccountEmail}
                onMasterSlotsUpdated={(payload) => {
                  setMasterSlots(payload.templates);
                  setServiceAccountEmail(payload.serviceAccountEmail);
                  if (payload.message) {
                    showToast(payload.message);
                  }
                }}
                onJobAnalyzed={handleJobAnalyzed}
                onStatusChange={handleStatusChange}
                onJobUpdated={(updatedJob) => {
                  setJobs((prev) =>
                    prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)),
                  );
                }}
                onScanComplete={handleScanComplete}
                onSourcesChanged={() => loadData(false)}
                onSheetSynced={(syncedSources) => {
                  setSources(syncedSources);
                  showToast(`Synced ${syncedSources.length} sources from Google Sheet`);
                }}
                onJumpToFeed={() => setActiveTab('feed')}
              />
            )}

            {activeTab === 'applied' && (
              <div className="space-y-3">
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Applied History ({appliedJobs.length})
                </h2>
                <AppliedHistoryTab
                  jobs={appliedJobs}
                  onStatusChange={handleStatusChange}
                  onJobUpdated={(updatedJob) => {
                    setJobs((prev) =>
                      prev.map((j) => (j.id === updatedJob.id ? updatedJob : j)),
                    );
                  }}
                />
              </div>
            )}
          </>
        )}
      </main>

      {/* Toast Notification */}
      {toast && (
        <div className="fixed inset-x-0 bottom-20 z-40 mx-auto flex max-w-md justify-center px-4">
          <div className="flex items-center gap-3 rounded-2xl bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:bg-slate-800">
            <span>{toast.message}</span>
            {toast.undoJobId && (
              <button
                type="button"
                onClick={() => {
                  const id = toast.undoJobId!;
                  setToast(null);
                  void handleStatusChange(id, 'pending_review');
                }}
                className="font-bold text-sky-400 underline"
              >
                Undo
              </button>
            )}
          </div>
        </div>
      )}

      {/* Fixed Bottom Mobile Tab Bar */}
      <nav
        aria-label="Primary navigation"
        className="safe-pb fixed inset-x-0 bottom-0 z-30 border-t border-slate-200/90 bg-white/95 backdrop-blur-md dark:border-slate-800/90 dark:bg-[#0b1120]/95"
      >
        <div className="mx-auto grid max-w-2xl grid-cols-3 gap-1 px-2 pt-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('feed')}
            className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] font-semibold transition ${
              activeTab === 'feed'
                ? 'text-[#003366] dark:text-sky-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <div className="relative">
              <Briefcase className="h-5 w-5" />
              {pendingJobs.length > 0 && (
                <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#003366] px-1 text-[10px] font-bold text-white dark:bg-sky-500">
                  {pendingJobs.length}
                </span>
              )}
            </div>
            <span className="mt-1">Daily Feed</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('sources')}
            className={`flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] font-semibold transition ${
              activeTab === 'sources'
                ? 'text-[#003366] dark:text-sky-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <PlusCircle className="h-5 w-5" />
            <span className="mt-1">Add &amp; Sources</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('applied')}
            className={`relative flex flex-col items-center justify-center rounded-xl py-1.5 text-[11px] font-semibold transition ${
              activeTab === 'applied'
                ? 'text-[#003366] dark:text-sky-400'
                : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <div className="relative">
              <CheckSquare className="h-5 w-5" />
              {appliedJobs.length > 0 && (
                <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-600 px-1 text-[10px] font-bold text-white">
                  {appliedJobs.length}
                </span>
              )}
            </div>
            <span className="mt-1">Applied</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
