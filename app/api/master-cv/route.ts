import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthenticated } from '@/lib/auth';
import {
  CvValidationError,
  validatePdfBinary,
  validateTailoredCvContent,
} from '@/lib/cv-validator';
import { validateDocxBinary } from '@/lib/docx-template';
import {
  convertDocxToPdf,
  isPdfConverterConfigured,
} from '@/lib/docx-to-pdf';
import { parseUploadedCvToTemplate } from '@/lib/gemini';
import { getConfiguredServiceAccountEmail } from '@/lib/google-docs';
import {
  deleteMasterCvProfile,
  getMasterCvSlots,
  hashDocxBuffer,
  normalizeMasterCvLanguage,
  saveMasterCvProfile,
  syncGoogleDocMasterCv,
} from '@/lib/master-cv-store';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const googleDocActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('link_google_doc'),
    language: z.enum(['en', 'he']),
    googleDocUrl: z.string().trim().min(5, 'Please paste a Google Doc URL or ID.'),
  }),
  z.object({
    action: z.literal('sync_google_doc'),
    language: z.enum(['en', 'he']),
  }),
]);

export async function GET() {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const templates = await getMasterCvSlots();
    return NextResponse.json({
      templates,
      pdfConverterConfigured: isPdfConverterConfigured(),
      serviceAccountEmail: getConfiguredServiceAccountEmail(),
    });
  } catch (error) {
    console.error('[api/master-cv GET] Error:', error);
    return NextResponse.json(
      { error: 'Failed to load Master CV templates.' },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const contentType = (request.headers.get('content-type') || '').toLowerCase();

    // Option B: Google Docs Link / Manual Sync (JSON body)
    if (contentType.includes('application/json')) {
      const body = await request.json().catch(() => null);
      const parsed = googleDocActionSchema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: parsed.error.issues[0]?.message || 'Invalid Google Doc payload.' },
          { status: 400 },
        );
      }

      const language = parsed.data.language;
      const syncResult = await syncGoogleDocMasterCv({
        language,
        googleDocUrlOrId:
          parsed.data.action === 'link_google_doc'
            ? parsed.data.googleDocUrl
            : undefined,
        verifyPdf: true,
      });

      const templates = await getMasterCvSlots();
      return NextResponse.json(
        {
          language,
          changed: syncResult.changed,
          pdfVerified: syncResult.pdfVerified,
          pageCount: syncResult.pageCount,
          templates,
          serviceAccountEmail: getConfiguredServiceAccountEmail(),
        },
        { status: parsed.data.action === 'link_google_doc' ? 201 : 200 },
      );
    }

    // Option A: Upload .docx file (multipart/form-data)
    const formData = await request.formData();
    const language = normalizeMasterCvLanguage(formData.get('language'));
    const entry = formData.get('file');

    if (!(entry instanceof File)) {
      return NextResponse.json(
        { error: 'Please select your .docx CV file.' },
        { status: 400 },
      );
    }

    if (entry.size === 0 || entry.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'CV file must be non-empty and under 5 MB.' },
        { status: 400 },
      );
    }

    const filename = entry.name || `resume_${language}.docx`;
    const mimeType =
      entry.type ||
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const isDocx =
      filename.toLowerCase().endsWith('.docx') ||
      mimeType ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    if (!isDocx) {
      return NextResponse.json(
        {
          error:
            'Please upload a Word (.docx) file so the bot can preserve 100% of your exact layout and typography.',
        },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await entry.arrayBuffer());
    const docxCheck = await validateDocxBinary(buffer);
    if (!docxCheck.valid) {
      return NextResponse.json(
        { error: docxCheck.errors.join(' ') },
        { status: 400 },
      );
    }

    const parsed = await parseUploadedCvToTemplate({
      filename,
      mimeType,
      buffer,
      language,
    });

    const contentCheck = validateTailoredCvContent(
      parsed.template,
      undefined,
      undefined,
      language,
    );
    if (!contentCheck.valid) {
      throw new CvValidationError(contentCheck.errors);
    }

    let pageCount: number | null = null;
    let pdfVerified = false;
    if (isPdfConverterConfigured()) {
      const pdfBuf = await convertDocxToPdf(buffer, filename);
      const pdfCheck = await validatePdfBinary(pdfBuf);
      if (!pdfCheck.valid) {
        throw new CvValidationError(pdfCheck.errors);
      }
      pageCount = pdfCheck.pageCount;
      pdfVerified = true;
    }

    await saveMasterCvProfile({
      language,
      sourceType: 'upload',
      filename,
      rawText: parsed.rawText,
      structured: parsed.template,
      originalFileBase64: buffer.toString('base64'),
      originalMimeType: mimeType,
      googleDocUrl: null,
      googleDocId: null,
      lastSyncedAt: null,
      contentHash: hashDocxBuffer(buffer),
    });

    const templates = await getMasterCvSlots();
    return NextResponse.json(
      {
        language,
        pdfVerified,
        pageCount,
        templates,
        serviceAccountEmail: getConfiguredServiceAccountEmail(),
      },
      { status: 201 },
    );
  } catch (error) {
    console.error('[api/master-cv POST] Error:', error);
    const message =
      error instanceof CvValidationError
        ? error.message
        : error instanceof Error
          ? error.message
          : 'Failed to process Master CV template.';
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const language = normalizeMasterCvLanguage(searchParams.get('language'));

    await deleteMasterCvProfile(language);
    const templates = await getMasterCvSlots();

    return NextResponse.json({
      ok: true,
      language,
      templates,
      serviceAccountEmail: getConfiguredServiceAccountEmail(),
    });
  } catch (error) {
    console.error('[api/master-cv DELETE] Error:', error);
    return NextResponse.json(
      { error: 'Failed to clear Master CV template.' },
      { status: 500 },
    );
  }
}
