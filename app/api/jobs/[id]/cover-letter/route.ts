import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthenticated } from '@/lib/auth';
import { generateCoverLetterAndNote } from '@/lib/gemini';
import { normalizeMasterCvLanguage } from '@/lib/master-cv-store';
import { getSupabaseAdmin, JOB_PUBLIC_COLUMNS } from '@/lib/supabase';
import type { JobRecord, TailoredCV } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const requestSchema = z.object({
  regenerate: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const rawBody = await request.json().catch(() => ({}));
    const parsedBody = requestSchema.safeParse(rawBody ?? {});
    const regenerate = parsedBody.success ? Boolean(parsedBody.data.regenerate) : false;

    const supabase = getSupabaseAdmin();
    const { data: existing, error: fetchError } = await supabase
      .from('jobs')
      .select(`${JOB_PUBLIC_COLUMNS}, job_description`)
      .eq('id', id)
      .maybeSingle();

    if (fetchError) {
      return NextResponse.json({ error: fetchError.message }, { status: 500 });
    }
    if (!existing) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
    }

    const jobRow = existing as JobRecord & { job_description?: string | null };

    if (
      !regenerate &&
      jobRow.cover_letter_text?.trim() &&
      jobRow.personal_note_text?.trim()
    ) {
      return NextResponse.json({
        job: jobRow,
        cached: true,
      });
    }

    const language = normalizeMasterCvLanguage(jobRow.language);
    const jobDescription =
      jobRow.job_description?.trim() ||
      `${jobRow.title} at ${jobRow.company}\n${jobRow.summary_hebrew}`;

    const generated = await generateCoverLetterAndNote({
      company: jobRow.company,
      title: jobRow.title,
      language,
      jobDescription,
      tailoredCv: jobRow.tailored_cv_json as TailoredCV,
    });

    const nowIso = new Date().toISOString();
    const { data: updated, error: updateError } = await supabase
      .from('jobs')
      .update({
        cover_letter_text: generated.coverLetter,
        personal_note_text: generated.personalNote,
        cover_letter_pdf_base64: null,
        personal_note_pdf_base64: null,
        cover_letter_updated_at: nowIso,
      })
      .eq('id', id)
      .select(JOB_PUBLIC_COLUMNS)
      .single();

    if (updateError) {
      return NextResponse.json({ error: updateError.message }, { status: 500 });
    }

    return NextResponse.json({
      job: updated,
      cached: false,
    });
  } catch (error) {
    console.error('[api/jobs/[id]/cover-letter POST] Error:', error);
    const message =
      error instanceof Error
        ? error.message
        : 'Failed to generate cover letter & personal note.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
