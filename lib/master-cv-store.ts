import { createHash } from 'node:crypto';
import { CvValidationError, validatePdfBinary, validateTailoredCvContent } from './cv-validator';
import { convertDocxToPdf, isPdfConverterConfigured } from './docx-to-pdf';
import { parseUploadedCvToTemplate } from './gemini';
import { fetchGoogleDocAsDocx, parseGoogleDocId } from './google-docs';
import { getDefaultMasterCvTemplate } from './master-cv';
import { getSupabaseAdmin } from './supabase';
import type {
  CvLanguage,
  MasterCvProfilePublic,
  MasterCvProfileRecord,
  MasterCvSlotState,
  MasterCvSlotsMap,
  MasterCvSourceType,
  TailoredCV,
} from './types';

export { getDefaultMasterCvTemplate };

const LEGACY_DEFAULT_ID = 'default';
const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function hashDocxBuffer(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export function normalizeMasterCvLanguage(raw: unknown): CvLanguage {
  return raw === 'he' ? 'he' : 'en';
}

export function toPublicMasterCvProfile(
  profile: MasterCvProfileRecord | null,
): MasterCvProfilePublic | null {
  if (!profile) return null;
  const language: CvLanguage = profile.language === 'he' ? 'he' : 'en';
  const sourceType: MasterCvSourceType =
    profile.source_type === 'google_doc' ? 'google_doc' : 'upload';

  return {
    id: profile.id,
    language,
    source_type: sourceType,
    filename: profile.filename,
    raw_text: profile.raw_text,
    structured_json: profile.structured_json,
    hasOriginalDocx: Boolean(profile.original_file_base64),
    google_doc_url: profile.google_doc_url ?? null,
    google_doc_id: profile.google_doc_id ?? null,
    last_synced_at: profile.last_synced_at ?? null,
    updated_at: profile.updated_at,
  };
}

function toSlotState(
  language: CvLanguage,
  profile: MasterCvProfileRecord | null,
): MasterCvSlotState {
  const pub = toPublicMasterCvProfile(profile);
  return {
    language,
    configured: Boolean(profile?.original_file_base64),
    hasOriginalDocx: Boolean(profile?.original_file_base64),
    sourceType: pub?.source_type ?? null,
    profile: pub,
    template: profile?.structured_json ?? null,
  };
}

export async function getMasterCvSlot(
  language: CvLanguage,
): Promise<MasterCvProfileRecord | null> {
  const supabase = getSupabaseAdmin();
  const ids = language === 'en' ? ['en', LEGACY_DEFAULT_ID] : ['he'];

  const { data, error } = await supabase
    .from('master_cv_profile')
    .select('*')
    .in('id', ids);

  if (error) {
    throw new Error(`Failed to load ${language.toUpperCase()} master CV: ${error.message}`);
  }

  const rows = (data ?? []) as MasterCvProfileRecord[];
  const exact = rows.find((r) => r.id === language);
  if (exact) return exact;
  if (language === 'en') {
    return rows.find((r) => r.id === LEGACY_DEFAULT_ID) ?? null;
  }
  return null;
}

export async function getMasterCvSlots(): Promise<MasterCvSlotsMap> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from('master_cv_profile')
    .select('*')
    .in('id', ['en', 'he', LEGACY_DEFAULT_ID]);

  if (error) {
    throw new Error(`Failed to load master CV templates: ${error.message}`);
  }

  const rows = (data ?? []) as MasterCvProfileRecord[];
  const enRow =
    rows.find((r) => r.id === 'en') ??
    rows.find((r) => r.id === LEGACY_DEFAULT_ID) ??
    null;
  const heRow = rows.find((r) => r.id === 'he') ?? null;

  return {
    en: toSlotState('en', enRow),
    he: toSlotState('he', heRow),
  };
}

export async function getActiveMasterCv(language: CvLanguage = 'en'): Promise<{
  template: TailoredCV;
  profile: MasterCvProfileRecord | null;
}> {
  const profile = await getMasterCvSlot(language);
  if (!profile) {
    return {
      template: getDefaultMasterCvTemplate(),
      profile: null,
    };
  }
  return {
    template: profile.structured_json,
    profile,
  };
}

export async function saveMasterCvProfile(params: {
  language: CvLanguage;
  sourceType: MasterCvSourceType;
  filename: string;
  rawText: string;
  structured: TailoredCV;
  originalFileBase64?: string | null;
  originalMimeType?: string | null;
  googleDocUrl?: string | null;
  googleDocId?: string | null;
  lastSyncedAt?: string | null;
  contentHash?: string | null;
}): Promise<MasterCvProfileRecord> {
  const supabase = getSupabaseAdmin();
  const nowIso = new Date().toISOString();

  const { data, error } = await supabase
    .from('master_cv_profile')
    .upsert(
      {
        id: params.language,
        language: params.language,
        source_type: params.sourceType,
        filename: params.filename,
        raw_text: params.rawText,
        structured_json: params.structured,
        original_file_base64: params.originalFileBase64 ?? null,
        original_mime_type: params.originalMimeType ?? DOCX_MIME_TYPE,
        google_doc_url: params.googleDocUrl ?? null,
        google_doc_id: params.googleDocId ?? null,
        last_synced_at: params.lastSyncedAt ?? null,
        content_hash: params.contentHash ?? null,
        updated_at: nowIso,
      },
      { onConflict: 'id' },
    )
    .select('*')
    .single();

  if (error) {
    throw new Error(`Failed to save ${params.language.toUpperCase()} master CV: ${error.message}`);
  }

  return data as MasterCvProfileRecord;
}

export async function syncGoogleDocMasterCv(params: {
  language: CvLanguage;
  googleDocUrlOrId?: string;
  verifyPdf?: boolean;
}): Promise<{
  changed: boolean;
  profile: MasterCvProfileRecord;
  template: TailoredCV;
  docxBuffer: Buffer;
  pdfVerified: boolean;
  pageCount: number | null;
}> {
  const existing = await getMasterCvSlot(params.language);
  const rawDocRef =
    params.googleDocUrlOrId?.trim() ||
    existing?.google_doc_url ||
    existing?.google_doc_id ||
    '';

  if (!rawDocRef) {
    throw new Error(
      `No Google Doc URL is linked for the ${params.language.toUpperCase()} Master CV template.`,
    );
  }

  const parsedRef = parseGoogleDocId(rawDocRef);
  const fetched = await fetchGoogleDocAsDocx(parsedRef.canonicalUrl, {
    language: params.language,
  });

  const isSameDoc = existing?.google_doc_id === fetched.docId;
  const isSameHash =
    isSameDoc &&
    Boolean(existing?.content_hash) &&
    existing?.content_hash === fetched.contentHash &&
    Boolean(existing?.original_file_base64);

  if (isSameHash && existing) {
    const supabase = getSupabaseAdmin();
    const syncTime = new Date().toISOString();
    const { data: touched, error: touchErr } = await supabase
      .from('master_cv_profile')
      .update({
        last_synced_at: syncTime,
        google_doc_url: fetched.canonicalUrl,
      })
      .eq('id', existing.id)
      .select('*')
      .single();

    const updatedProfile = (!touchErr && touched
      ? touched
      : { ...existing, last_synced_at: syncTime }) as MasterCvProfileRecord;

    let pdfVerified = false;
    let pageCount: number | null = null;
    if (params.verifyPdf && isPdfConverterConfigured()) {
      const pdfBuf = await convertDocxToPdf(fetched.buffer, fetched.filename);
      const pdfCheck = await validatePdfBinary(pdfBuf);
      if (!pdfCheck.valid) {
        throw new CvValidationError(pdfCheck.errors);
      }
      pdfVerified = true;
      pageCount = pdfCheck.pageCount;
    }

    return {
      changed: false,
      profile: updatedProfile,
      template: updatedProfile.structured_json,
      docxBuffer: fetched.buffer,
      pdfVerified,
      pageCount,
    };
  }

  const parsed = await parseUploadedCvToTemplate({
    filename: fetched.filename,
    mimeType: DOCX_MIME_TYPE,
    buffer: fetched.buffer,
    language: params.language,
  });

  const contentCheck = validateTailoredCvContent(
    parsed.template,
    undefined,
    undefined,
    params.language,
  );
  if (!contentCheck.valid) {
    throw new CvValidationError(contentCheck.errors);
  }

  let pdfVerified = false;
  let pageCount: number | null = null;
  if (params.verifyPdf && isPdfConverterConfigured()) {
    const pdfBuf = await convertDocxToPdf(fetched.buffer, fetched.filename);
    const pdfCheck = await validatePdfBinary(pdfBuf);
    if (!pdfCheck.valid) {
      throw new CvValidationError(pdfCheck.errors);
    }
    pdfVerified = true;
    pageCount = pdfCheck.pageCount;
  }

  const nowIso = new Date().toISOString();
  const saved = await saveMasterCvProfile({
    language: params.language,
    sourceType: 'google_doc',
    filename: fetched.filename,
    rawText: parsed.rawText,
    structured: parsed.template,
    originalFileBase64: fetched.buffer.toString('base64'),
    originalMimeType: DOCX_MIME_TYPE,
    googleDocUrl: fetched.canonicalUrl,
    googleDocId: fetched.docId,
    lastSyncedAt: nowIso,
    contentHash: fetched.contentHash,
  });

  return {
    changed: true,
    profile: saved,
    template: saved.structured_json,
    docxBuffer: fetched.buffer,
    pdfVerified,
    pageCount,
  };
}

export class MissingLanguageTemplateError extends Error {
  readonly language: CvLanguage;

  constructor(language: CvLanguage) {
    const label = language === 'he' ? 'Hebrew (HE)' : 'English (EN)';
    super(
      `${label} Master CV template is not configured yet. Upload a .docx file or link a Google Doc for ${label} in Add & Sources.`,
    );
    this.name = 'MissingLanguageTemplateError';
    this.language = language;
  }
}

/**
 * Resolves the active `.docx` buffer and parsed template for a target language.
 * When the template is linked to a Google Doc and `forceLiveSync` is enabled (default),
 * it pulls the latest version live from Google Docs (fast SHA-256 hash check if unchanged).
 */
export async function getMasterCvForLanguage(
  language: CvLanguage,
  options?: { forceLiveSync?: boolean },
): Promise<{
  language: CvLanguage;
  profile: MasterCvProfileRecord;
  template: TailoredCV;
  docxBuffer: Buffer;
}> {
  const existing = await getMasterCvSlot(language);
  if (!existing) {
    throw new MissingLanguageTemplateError(language);
  }

  const shouldLiveSync =
    options?.forceLiveSync !== false &&
    existing.source_type === 'google_doc' &&
    Boolean(existing.google_doc_id || existing.google_doc_url);

  if (shouldLiveSync) {
    const synced = await syncGoogleDocMasterCv({
      language,
      verifyPdf: false,
    });
    return {
      language,
      profile: synced.profile,
      template: synced.template,
      docxBuffer: synced.docxBuffer,
    };
  }

  if (!existing.original_file_base64) {
    throw new MissingLanguageTemplateError(language);
  }

  return {
    language,
    profile: existing,
    template: existing.structured_json,
    docxBuffer: Buffer.from(existing.original_file_base64, 'base64'),
  };
}

export async function deleteMasterCvProfile(
  language: CvLanguage = 'en',
): Promise<void> {
  const supabase = getSupabaseAdmin();
  const ids = language === 'en' ? ['en', LEGACY_DEFAULT_ID] : ['he'];
  const { error } = await supabase
    .from('master_cv_profile')
    .delete()
    .in('id', ids);

  if (error) {
    throw new Error(`Failed to reset ${language.toUpperCase()} master CV: ${error.message}`);
  }
}
