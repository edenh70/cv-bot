import {
  buildAndValidateTemplateCv,
  type BuildTemplateCvResult,
} from './cv-validator';
import { extractTailorableBlocksFromDocx } from './docx-template';
import { analyzeAndTailorJob, type TailoredJobAnalysis } from './gemini';
import { scrapeUrlWithJina } from './jina';
import { checkJobLiveness, type JobLivenessResult } from './job-liveness';
import { detectJobLanguage } from './language';
import {
  getMasterCvForLanguage,
  MissingLanguageTemplateError,
} from './master-cv-store';
import { getSupabaseAdmin, JOB_PUBLIC_COLUMNS } from './supabase';
import type {
  CvLanguage,
  JobRecord,
  ResetOpenJobsResult,
  TailorableBlock,
  TailoredCV,
} from './types';

interface FullJobRow extends JobRecord {
  job_description?: string | null;
}

export interface LoadedTemplateContext {
  language: CvLanguage;
  template: TailoredCV;
  docxBuffer: Buffer;
}

export interface RetailorDeps {
  scrapeFn?: (url: string) => Promise<string>;
  getMasterTemplateFn?: (language: CvLanguage) => Promise<LoadedTemplateContext>;
  extractBlocksFn?: (
    docxBuffer: Buffer,
    masterTemplate: TailoredCV,
  ) => Promise<TailorableBlock[]>;
  analyzeFn?: typeof analyzeAndTailorJob;
  buildCvFn?: typeof buildAndValidateTemplateCv;
}

function buildUpdatePayload(params: {
  built: BuildTemplateCvResult;
  analysis: TailoredJobAnalysis;
  language: CvLanguage;
  jobDescription: string;
  previousStatus: JobRecord['status'];
}) {
  const nowIso = new Date().toISOString();
  const { built, analysis, language, jobDescription, previousStatus } = params;

  if (built.ok) {
    return {
      language,
      job_description: jobDescription.slice(0, 15000),
      match_score: analysis.match_score,
      summary_hebrew: analysis.summary_hebrew,
      changes_made: analysis.changes_made,
      tailored_cv_json: built.cv,
      tailoring_diffs_json: built.replacements,
      tailored_docx_base64: built.docxBuffer.toString('base64'),
      tailored_pdf_base64: built.pdfBuffer.toString('base64'),
      status:
        previousStatus === 'failed_validation'
          ? ('pending_review' as const)
          : previousStatus,
      validation_error: null,
      archive_reason: null,
      updated_at: nowIso,
    };
  }

  return {
    language,
    job_description: jobDescription.slice(0, 15000),
    match_score: analysis.match_score,
    summary_hebrew: analysis.summary_hebrew,
    changes_made: analysis.changes_made,
    tailored_cv_json: built.cv,
    tailoring_diffs_json: built.replacements,
    tailored_docx_base64: null,
    tailored_pdf_base64: null,
    status: 'failed_validation' as const,
    validation_error: built.validationError,
    archive_reason: null,
    updated_at: nowIso,
  };
}

/**
 * Re-tailors an existing job end-to-end:
 * 1. Fetches fresh job markdown (falling back to saved `job_description` if unreachable).
 * 2. Detects language (`he` vs `en`).
 * 3. Loads the latest Master CV template for that language (auto-syncing linked Google Docs).
 * 4. Extracts tailorable XML blocks, re-runs Gemini tailoring, patches `.docx` + converts to 1-page `.pdf`.
 * 5. Overwrites stored artifacts & updates `updated_at` for immediate UI cache busting.
 */
export async function retailorJobRow(
  existing: FullJobRow,
  options?: {
    overrideMarkdown?: string;
    templateContext?: LoadedTemplateContext;
    deps?: RetailorDeps;
    supabase?: ReturnType<typeof getSupabaseAdmin>;
  },
): Promise<JobRecord> {
  const supabase = options?.supabase ?? getSupabaseAdmin();
  const deps = options?.deps;

  const scrapeFn =
    deps?.scrapeFn ??
    ((u: string) =>
      scrapeUrlWithJina(u, 25000, { jinaTimeoutMs: 9000, directTimeoutMs: 6000 }));
  const getTemplateFn =
    deps?.getMasterTemplateFn ??
    ((lang: CvLanguage) => getMasterCvForLanguage(lang, { forceLiveSync: true }));
  const extractBlocksFn = deps?.extractBlocksFn ?? extractTailorableBlocksFromDocx;
  const analyzeFn = deps?.analyzeFn ?? analyzeAndTailorJob;
  const buildCvFn = deps?.buildCvFn ?? buildAndValidateTemplateCv;

  let markdown = options?.overrideMarkdown?.trim() || '';
  if (!markdown) {
    if (!existing.url) {
      if (existing.job_description && existing.job_description.trim().length >= 40) {
        markdown = existing.job_description;
      } else {
        throw new Error(
          'Cannot re-tailor pasted job without a saved job description.',
        );
      }
    } else {
      try {
        markdown = await scrapeFn(existing.url);
      } catch (err) {
        if (existing.job_description && existing.job_description.trim().length >= 40) {
          markdown = existing.job_description;
        } else {
          throw err;
        }
      }
    }
  }

  const language = detectJobLanguage(markdown, existing.title);
  const templateCtx =
    options?.templateContext && options.templateContext.language === language
      ? options.templateContext
      : await getTemplateFn(language);

  const allowedBlocks = await extractBlocksFn(
    templateCtx.docxBuffer,
    templateCtx.template,
  );
  if (allowedBlocks.length === 0) {
    throw new Error(
      `Could not match tailorable sections in the ${language.toUpperCase()} .docx template XML.`,
    );
  }

  const analysis = await analyzeFn(
    existing.url || 'Pasted raw job description',
    markdown,
    {
      company: existing.company,
      title: existing.title,
      language,
      masterTemplate: templateCtx.template,
      tailorableBlocks: allowedBlocks,
    },
  );

  const built = await buildCvFn({
    originalDocxBuffer: templateCtx.docxBuffer,
    masterTemplate: templateCtx.template,
    allowedBlocks,
    replacements: analysis.replacements,
    language,
    meta: {
      match_score: analysis.match_score,
      summary_hebrew: analysis.summary_hebrew,
      changes_made: analysis.changes_made,
    },
  });

  const updatePayload = {
    ...buildUpdatePayload({
      built,
      analysis,
      language,
      jobDescription: markdown,
      previousStatus: existing.status,
    }),
    ...(existing.language && existing.language !== language
      ? {
          cover_letter_pdf_base64: null,
          personal_note_pdf_base64: null,
        }
      : {}),
  };

  const { data: updated, error: updateError } = await supabase
    .from('jobs')
    .update(updatePayload)
    .eq('id', existing.id)
    .select(JOB_PUBLIC_COLUMNS)
    .single();

  if (updateError) {
    throw new Error(`Failed to save re-tailored CV: ${updateError.message}`);
  }

  return updated as JobRecord;
}

export async function retailorJobById(
  jobId: string,
  deps?: RetailorDeps,
): Promise<JobRecord> {
  const supabase = getSupabaseAdmin();
  const { data: existing, error: fetchError } = await supabase
    .from('jobs')
    .select(`${JOB_PUBLIC_COLUMNS}, job_description`)
    .eq('id', jobId)
    .maybeSingle();

  if (fetchError) {
    throw new Error(fetchError.message);
  }
  if (!existing) {
    const err = new Error('Job not found.');
    err.name = 'JobNotFoundError';
    throw err;
  }

  return retailorJobRow(existing as FullJobRow, { deps, supabase });
}

export async function resetOpenJobsBatch(options?: {
  jobIds?: string[];
  batchSize?: number;
  dryRun?: boolean;
  deps?: RetailorDeps & {
    checkLivenessFn?: (url: string) => Promise<JobLivenessResult>;
    supabase?: ReturnType<typeof getSupabaseAdmin>;
  };
}): Promise<ResetOpenJobsResult> {
  const supabase = options?.deps?.supabase ?? getSupabaseAdmin();
  const checkLivenessFn = options?.deps?.checkLivenessFn ?? checkJobLiveness;
  const getTemplateFn =
    options?.deps?.getMasterTemplateFn ??
    ((lang: CvLanguage) => getMasterCvForLanguage(lang, { forceLiveSync: true }));
  const batchSize = Math.max(1, Math.min(5, options?.batchSize ?? 3));
  const dryRun = Boolean(options?.dryRun);

  let query = supabase
    .from('jobs')
    .select(`${JOB_PUBLIC_COLUMNS}, job_description`)
    .in('status', ['pending_review', 'failed_validation'])
    .order('created_at', { ascending: false });

  if (options?.jobIds && options.jobIds.length > 0) {
    query = query.in('id', options.jobIds);
  }

  const { data, error } = await query;
  if (error) {
    throw new Error(`Failed to load open jobs: ${error.message}`);
  }

  const allOpen = (data ?? []) as FullJobRow[];
  const batch = allOpen.slice(0, batchSize);
  const remainingJobIds = allOpen.slice(batchSize).map((j) => j.id);

  const result: ResetOpenJobsResult = {
    totalOpen: allOpen.length,
    processed: batch.length,
    remainingJobIds,
    archived: [],
    rebuilt: [],
    skippedMissingTemplate: [],
    errors: [],
    updatedJobs: [],
  };

  const templateCache = new Map<CvLanguage, LoadedTemplateContext | MissingLanguageTemplateError>();

  const resolveTemplateCached = async (
    lang: CvLanguage,
  ): Promise<LoadedTemplateContext | null> => {
    const cached = templateCache.get(lang);
    if (cached instanceof MissingLanguageTemplateError) {
      return null;
    }
    if (cached) {
      return cached;
    }
    try {
      const loaded = await getTemplateFn(lang);
      templateCache.set(lang, loaded);
      return loaded;
    } catch (err) {
      if (err instanceof MissingLanguageTemplateError) {
        templateCache.set(lang, err);
        return null;
      }
      throw err;
    }
  };

  for (const job of batch) {
    try {
      const liveness: JobLivenessResult = job.url
        ? await checkLivenessFn(job.url)
        : {
            alive: true,
            markdown: job.job_description?.trim() || `${job.company} ${job.title}`,
            finalUrl: '',
          };

      if (liveness.alive === false) {
        if (!dryRun) {
          const { data: archivedRow, error: archErr } = await supabase
            .from('jobs')
            .update({
              status: 'archived',
              archive_reason: liveness.reason,
              tailored_docx_base64: null,
              tailored_pdf_base64: null,
              updated_at: new Date().toISOString(),
            })
            .eq('id', job.id)
            .select(JOB_PUBLIC_COLUMNS)
            .single();

          if (archErr) {
            throw new Error(`Failed to archive closed job: ${archErr.message}`);
          }
          if (archivedRow) {
            result.updatedJobs.push(archivedRow as JobRecord);
          }
        }
        result.archived.push({
          id: job.id,
          company: job.company,
          title: job.title,
          url: job.url,
          reason: `${liveness.reason} (${liveness.detail})`,
        });
        continue;
      }

      const markdown =
        liveness.alive === true
          ? liveness.markdown
          : job.job_description?.trim() || `${job.company} ${job.title}`;
      const language = detectJobLanguage(markdown, job.title);

      const templateCtx = await resolveTemplateCached(language);
      if (!templateCtx) {
        result.skippedMissingTemplate.push({
          id: job.id,
          company: job.company,
          title: job.title,
          url: job.url,
          language,
          reason: `Missing ${language.toUpperCase()} Master CV template`,
        });
        continue;
      }

      if (dryRun) {
        result.rebuilt.push({
          id: job.id,
          company: job.company,
          title: job.title,
          url: job.url,
          language,
          reason: 'Dry-run: live & ready to rebuild',
        });
        continue;
      }

      // Wipe stale CV artifacts first before regenerating fresh bilingual artifacts
      await supabase
        .from('jobs')
        .update({
          tailored_docx_base64: null,
          tailored_pdf_base64: null,
        })
        .eq('id', job.id);

      const rebuiltJob = await retailorJobRow(job, {
        overrideMarkdown: markdown,
        templateContext: templateCtx,
        deps: options?.deps,
        supabase,
      });

      result.updatedJobs.push(rebuiltJob);
      result.rebuilt.push({
        id: job.id,
        company: job.company,
        title: job.title,
        url: job.url,
        language: rebuiltJob.language ?? language,
      });
    } catch (err) {
      result.errors.push({
        id: job.id,
        company: job.company,
        title: job.title,
        url: job.url,
        error: err instanceof Error ? err.message : 'Unknown reset error',
      });
    }
  }

  return result;
}

