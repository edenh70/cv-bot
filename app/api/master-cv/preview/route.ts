import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { CvValidationError, validatePdfBinary } from '@/lib/cv-validator';
import {
  convertDocxToPdf,
  PdfConverterNotConfiguredError,
} from '@/lib/docx-to-pdf';
import {
  getMasterCvForLanguage,
  MissingLanguageTemplateError,
  normalizeMasterCvLanguage,
} from '@/lib/master-cv-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format');
    const language = normalizeMasterCvLanguage(searchParams.get('language'));
    const forceLiveSync = searchParams.get('live') === '1';

    const { profile, docxBuffer } = await getMasterCvForLanguage(language, {
      forceLiveSync,
    });
    const langTag = language.toUpperCase();

    if (format === 'docx') {
      return new Response(new Uint8Array(docxBuffer), {
        status: 200,
        headers: {
          'Content-Type':
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'Content-Disposition': `attachment; filename="Eden_Hadad_Master_CV_${langTag}.docx"`,
          'Cache-Control': 'private, no-store, max-age=0',
        },
      });
    }

    const pdfBuffer = await convertDocxToPdf(
      docxBuffer,
      profile.filename || `Eden_Hadad_Master_CV_${langTag}.docx`,
    );
    const pdfCheck = await validatePdfBinary(pdfBuffer);
    if (!pdfCheck.valid) {
      throw new CvValidationError(pdfCheck.errors);
    }

    return new Response(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="Eden_Hadad_Master_CV_${langTag}.pdf"`,
        'Cache-Control': 'private, no-store, max-age=0',
      },
    });
  } catch (error) {
    console.error('[api/master-cv/preview GET] Error:', error);
    if (error instanceof PdfConverterNotConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof MissingLanguageTemplateError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message =
      error instanceof CvValidationError || error instanceof Error
        ? error.message
        : 'Failed to generate Master CV preview.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
