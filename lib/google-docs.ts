import { createHash, createSign } from 'node:crypto';
import { validateDocxBinary } from './docx-template';
import type { CvLanguage } from './types';

export interface ParsedGoogleDocRef {
  docId: string;
  canonicalUrl: string;
  exportDocxUrl: string;
}

export interface FetchedGoogleDocResult {
  buffer: Buffer;
  filename: string;
  docId: string;
  canonicalUrl: string;
  contentHash: string;
}

const BARE_DOC_ID_REGEX = /^[a-zA-Z0-9_-]{20,100}$/;
const URL_DOC_ID_REGEX = /\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]{15,120})/;

export function parseGoogleDocId(input: string): ParsedGoogleDocRef {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Google Doc URL or ID cannot be empty.');
  }

  let docId: string | null = null;
  if (BARE_DOC_ID_REGEX.test(trimmed)) {
    docId = trimmed;
  } else {
    const match = trimmed.match(URL_DOC_ID_REGEX);
    if (match) {
      docId = match[1];
    } else {
      try {
        const u = new URL(trimmed);
        if (u.hostname.endsWith('docs.google.com')) {
          const idParam = u.searchParams.get('id');
          if (idParam && BARE_DOC_ID_REGEX.test(idParam)) {
            docId = idParam;
          }
        }
      } catch {
        // handled below
      }
    }
  }

  if (!docId) {
    throw new Error(
      'Invalid Google Doc URL or ID. Paste a link like https://docs.google.com/document/d/.../edit',
    );
  }

  return {
    docId,
    canonicalUrl: `https://docs.google.com/document/d/${docId}/edit`,
    exportDocxUrl: `https://docs.google.com/document/d/${docId}/export?format=docx`,
  };
}

interface ServiceAccountCredentials {
  clientEmail: string;
  privateKey: string;
}

function getServiceAccountCredentials(): ServiceAccountCredentials | null {
  const rawJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as {
        client_email?: string;
        private_key?: string;
      };
      if (parsed.client_email && parsed.private_key) {
        return {
          clientEmail: parsed.client_email.trim(),
          privateKey: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch {
      // fall through to individual vars
    }
  }

  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY?.trim();
  if (email && key) {
    return {
      clientEmail: email,
      privateKey: key.replace(/\\n/g, '\n'),
    };
  }

  return null;
}

export function getConfiguredServiceAccountEmail(): string | null {
  return getServiceAccountCredentials()?.clientEmail ?? null;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function mintServiceAccountAccessToken(
  creds: ServiceAccountCredentials,
  fetchFn: typeof fetch,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimSet = base64UrlEncode(
    JSON.stringify({
      iss: creds.clientEmail,
      scope: 'https://www.googleapis.com/auth/drive.readonly',
      aud: 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    }),
  );

  const signingInput = `${header}.${claimSet}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.privateKey));
  const assertion = `${signingInput}.${signature}`;

  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(10_000),
    cache: 'no-store',
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text().catch(() => '');
    throw new Error(
      `Google Service Account auth failed (${tokenRes.status}): ${errText.slice(0, 180)}`,
    );
  }

  const tokenData = (await tokenRes.json()) as { access_token?: string };
  if (!tokenData.access_token) {
    throw new Error('Google OAuth token response did not include access_token.');
  }

  return tokenData.access_token;
}

function extractFilenameFromDisposition(
  headerValue: string | null,
  fallbackLanguage?: CvLanguage,
): string {
  const fallback =
    fallbackLanguage === 'he'
      ? 'GoogleDoc_CV_HE.docx'
      : fallbackLanguage === 'en'
        ? 'GoogleDoc_CV_EN.docx'
        : 'GoogleDoc_CV.docx';

  if (!headerValue) return fallback;

  const utf8Match = headerValue.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded) {
        return decoded.toLowerCase().endsWith('.docx') ? decoded : `${decoded}.docx`;
      }
    } catch {
      // fall through
    }
  }

  const basicMatch = headerValue.match(/filename="?([^";\n]+)"?/i);
  if (basicMatch?.[1]) {
    const name = basicMatch[1].trim();
    if (name) {
      return name.toLowerCase().endsWith('.docx') ? name : `${name}.docx`;
    }
  }

  return fallback;
}

function buildPrivateDocInstruction(serviceAccountEmail: string | null): string {
  if (serviceAccountEmail) {
    return `Google Doc is private or inaccessible. Share the Doc with ${serviceAccountEmail} (Viewer) or change General access to "Anyone with the link" (Viewer), then retry.`;
  }
  return 'Google Doc is private. Open the Doc → Share → General access → change to "Anyone with the link" (Viewer), then retry.';
}

/**
 * Fetches the latest version of a Google Doc exported as `.docx`.
 * Uses Service Account Drive API (`drive.readonly`) if configured, with automatic
 * fallback to Google Docs' direct `.docx` export URL for shared links.
 */
export async function fetchGoogleDocAsDocx(
  docIdOrUrl: string,
  options?: {
    language?: CvLanguage;
    fetchFn?: typeof fetch;
  },
): Promise<FetchedGoogleDocResult> {
  const { docId, canonicalUrl, exportDocxUrl } = parseGoogleDocId(docIdOrUrl);
  const fetchFn = options?.fetchFn ?? fetch;
  const creds = getServiceAccountCredentials();
  const serviceAccountEmail = creds?.clientEmail ?? null;

  let response: Response | null = null;

  if (creds) {
    try {
      const accessToken = await mintServiceAccountAccessToken(creds, fetchFn);
      const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(docId)}/export?mimeType=${encodeURIComponent('application/vnd.openxmlformats-officedocument.wordprocessingml.document')}`;
      const driveRes = await fetchFn(driveUrl, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
        redirect: 'follow',
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      });

      if (driveRes.ok) {
        response = driveRes;
      } else if (driveRes.status !== 403 && driveRes.status !== 404) {
        throw new Error(
          `Google Drive export failed (${driveRes.status} ${driveRes.statusText}).`,
        );
      }
    } catch (err) {
      // Fall back to link-shared export URL below if Drive API call was unauthorized/not shared
      if (err instanceof Error && !/403|404/.test(err.message)) {
        // Still try public export URL if available
      }
    }
  }

  if (!response) {
    response = await fetchFn(exportDocxUrl, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    });
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (
    response.status === 401 ||
    response.status === 403 ||
    contentType.includes('text/html')
  ) {
    throw new Error(buildPrivateDocInstruction(serviceAccountEmail));
  }

  if (response.status === 404) {
    throw new Error(
      'Google Doc not found (404). Check the Google Doc URL/ID and make sure the document exists.',
    );
  }

  if (!response.ok) {
    throw new Error(
      `Failed to export Google Doc as .docx (${response.status} ${response.statusText}).`,
    );
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  const docxCheck = await validateDocxBinary(buffer);
  if (!docxCheck.valid) {
    throw new Error(
      `Google Doc export did not return a valid .docx file: ${docxCheck.errors.join(' ')}`,
    );
  }

  const filename = extractFilenameFromDisposition(
    response.headers.get('content-disposition'),
    options?.language,
  );
  const contentHash = createHash('sha256').update(buffer).digest('hex');

  return {
    buffer,
    filename,
    docId,
    canonicalUrl,
    contentHash,
  };
}

