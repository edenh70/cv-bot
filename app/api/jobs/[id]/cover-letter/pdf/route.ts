import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { CvValidationError, validatePdfBinary } from '@/lib/cv-validator';
import { PdfConverterNotConfiguredError } from '@/lib/docx-to-pdf';
import { generateLetterPdfBuffer } from '@/lib/letter-pdf';
import { normalizeMasterCvLanguage } from '@/lib/master-cv-store';
import { getSupabaseAdmin } from '@/lib/supabase';
import type { LetterDocType, TailoredCV } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function sanitizeFilenameSegment(input: string): string {
  const cleaned = input
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'Company';
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const { searchParams } = new URL(request.url);
    const rawType = searchParams.get('type');
    const docType: LetterDocType =
      rawType === 'personal_note' ? 'personal_note' : 'cover_letter';
    const inlineParam = searchParams.get('inline');
    const downloadParam = searchParams.get('download');

    const supabase = getSupabaseAdmin();
    const { data: job, error } = await supabase
      .from('jobs')
      .select(
        'id, company, title, language, tailored_cv_json, cover_letter_text, personal_note_text, cover_letter_pdf_base64, personal_note_pdf_base64',
      )
      .eq('id', id)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    if (!job) {
      return NextResponse.json({ error: 'Job not found.' }, { status: 404 });
    }

    const bodyText =
      docType === 'cover_letter'
        ? (job.cover_letter_text as string | null)
        : (job.personal_note_text as string | null);

    if (!bodyText?.trim()) {
      return NextResponse.json(
        {
          error:
            docType === 'cover_letter'
              ? 'Generate the Cover Letter first before exporting to PDF.'
              : 'Generate the Personal Note first before exporting to PDF.',
        },
        { status: 400 },
      );
    }

    const cachedBase64 =
      docType === 'cover_letter'
        ? (job.cover_letter_pdf_base64 as string | null)
        : (job.personal_note_pdf_base64 as string | null);

    let pdfBuffer: Buffer | null = null;
    if (cachedBase64) {
      const candidate = Buffer.from(cachedBase64, 'base64');
      const check = await validatePdfBinary(candidate);
      if (check.valid && check.pageCount === 1) {
        pdfBuffer = candidate;
      }
    }

    if (!pdfBuffer) {
      const language = normalizeMasterCvLanguage(job.language);
      const tailoredCv = job.tailored_cv_json as TailoredCV | null;
      const candidateName =
        tailoredCv?.name?.trim() || (language === 'he' ? 'עדן חדד' : 'Eden Hadad');

      pdfBuffer = await generateLetterPdfBuffer({
        docType,
        language,
        bodyText,
        candidateName,
        contactLine: tailoredCv?.contactLine,
        company: job.company,
        title: job.title,
      });

      const cacheColumn =
        docType === 'cover_letter'
          ? 'cover_letter_pdf_base64'
          : 'personal_note_pdf_base64';

      await supabase
        .from('jobs')
        .update({ [cacheColumn]: pdfBuffer.toString('base64') })
        .eq('id', job.id);
    }

    const safeCompany = sanitizeFilenameSegment(job.company);
    const label = docType === 'cover_letter' ? 'Cover_Letter' : 'Personal_Note';
    const filename = `Eden_Hadad_${label}_${safeCompany}.pdf`;
    const isInline = inlineParam === '1' && downloadParam !== '1';
    const disposition = isInline ? 'inline' : 'attachment';

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename="${filename}"`,
        'Cache-Control': 'private, no-store, max-age=0',
      },
    });
  } catch (error) {
    console.error('[api/jobs/[id]/cover-letter/pdf GET] Error:', error);
    if (error instanceof PdfConverterNotConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    const message =
      error instanceof CvValidationError || error instanceof Error
        ? error.message
        : 'Failed to export PDF.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
