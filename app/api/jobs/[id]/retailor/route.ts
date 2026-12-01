import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { CvValidationError } from '@/lib/cv-validator';
import { PdfConverterNotConfiguredError } from '@/lib/docx-to-pdf';
import { retailorJobById } from '@/lib/job-reset';
import { MissingLanguageTemplateError } from '@/lib/master-cv-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await context.params;
    const updated = await retailorJobById(id);

    return NextResponse.json({ job: updated });
  } catch (error) {
    console.error('[api/jobs/[id]/retailor POST] Error:', error);
    if (error instanceof PdfConverterNotConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof MissingLanguageTemplateError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && error.name === 'JobNotFoundError') {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    const message =
      error instanceof CvValidationError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Failed to re-tailor CV.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
