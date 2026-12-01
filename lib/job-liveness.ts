import {
  cleanScrapedMarkdown,
  detectBotBlock,
  htmlToMarkdown,
  normalizeAndValidateUrl,
} from './jina';

export type JobLivenessResult =
  | {
      alive: true;
      markdown: string;
      finalUrl: string;
    }
  | {
      alive: false;
      reason: 'Job closed/expired';
      detail: string;
    }
  | {
      alive: 'unknown';
      reason: string;
    };

const CLOSED_JOB_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  {
    pattern: /no longer accepting (?:applications|candidates|submissions)/i,
    label: 'Posting no longer accepting applications',
  },
  {
    pattern: /(?:this\s+)?(?:position|job|role|opening|requisition)\s+(?:has\s+been|is|was)\s+(?:closed|filled|expired|removed|archived)/i,
    label: 'Position closed or filled',
  },
  {
    pattern: /(?:job|position|posting)\s+(?:is\s+)?(?:no longer|not)\s+(?:available|active|open)/i,
    label: 'Job no longer available',
  },
  {
    pattern: /(?:sorry,\s*)?(?:this\s+)?job\s+(?:could\s+not\s+be\s+found|was\s+not\s+found|not\s+found)/i,
    label: 'Job posting not found',
  },
  {
    pattern: /this\s+job\s+is\s+no\s+longer\s+active/i,
    label: 'Job is no longer active',
  },
  {
    pattern: /המשרה\s+(?:כבר\s+)?(?:אינה\s+פעילה|לא\s+פעילה|נסגרה|אוישה|כבר\s+אוישה|הוסרה|פגה|לא\s+נמצאה|כבר\s+לא\s+זמינה|אינה\s+זמינה)/,
    label: 'Hebrew posting marked closed/inactive',
  },
  {
    pattern: /(?:לא\s+ניתן\s+עוד\s+להגיש\s+מועמדות|המודעה\s+(?:הוסרה|אינה\s+פעילה|נסגרה))/,
    label: 'Hebrew posting closed to applications',
  },
];

const GENERIC_CAREERS_PATHS = new Set([
  '/',
  '/careers',
  '/career',
  '/jobs',
  '/job',
  '/open-positions',
  '/positions',
  '/search',
  '/he/careers',
  '/en/careers',
  '/he/jobs',
  '/en/jobs',
  '/drushim',
]);

export function detectClosedJobReason(text: string): string | null {
  if (!text) return null;
  for (const { pattern, label } of CLOSED_JOB_PATTERNS) {
    if (pattern.test(text)) {
      return label;
    }
  }
  return null;
}

export function isGenericCareersRedirect(
  originalUrl: string,
  finalUrl: string,
): boolean {
  try {
    const orig = new URL(originalUrl);
    const fin = new URL(finalUrl);

    const origPath = orig.pathname.replace(/\/+$/, '') || '/';
    const finPath = fin.pathname.replace(/\/+$/, '') || '/';

    if (origPath === finPath) return false;

    const origSegments = origPath.split('/').filter(Boolean);
    const finSegments = finPath.split('/').filter(Boolean);

    // Original URL looked like a specific job detail page (>= 2 segments or numeric ID)
    const origHadSpecificJob =
      origSegments.length >= 2 || /\d{4,}/.test(origPath);
    if (!origHadSpecificJob) return false;

    if (GENERIC_CAREERS_PATHS.has(finPath.toLowerCase())) {
      return true;
    }

    // Redirected to a strictly shorter generic parent careers listing
    if (
      finSegments.length < origSegments.length &&
      finSegments.length <= 2 &&
      !fin.searchParams.has('id') &&
      !fin.searchParams.has('jobId')
    ) {
      const lastFin = finSegments[finSegments.length - 1]?.toLowerCase() ?? '';
      if (
        finSegments.length === 0 ||
        ['careers', 'career', 'jobs', 'open-positions', 'positions'].includes(lastFin)
      ) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

function extractJinaFinalUrl(jinaMarkdown: string, fallbackUrl: string): string {
  const match = jinaMarkdown.match(/^URL Source:\s*(https?:\/\/\S+)/m);
  return match?.[1]?.trim() || fallbackUrl;
}

function detectJinaTargetErrorStatus(jinaMarkdown: string): number | null {
  const warnMatch = jinaMarkdown.match(
    /^Warning:\s*Target URL returned error\s*(\d{3})/im,
  );
  if (warnMatch) {
    return parseInt(warnMatch[1], 10);
  }
  return null;
}

/**
 * Checks whether a job posting URL is still live.
 * Never falsely archives jobs behind temporary WAF/403/429 blocks — tries Jina
 * fallback and returns `{ alive: 'unknown' }` if both are blocked or timed out.
 */
export async function checkJobLiveness(
  rawUrl: string,
  options?: { fetchFn?: typeof fetch },
): Promise<JobLivenessResult> {
  const normalizedUrl = normalizeAndValidateUrl(rawUrl);
  const fetchFn = options?.fetchFn ?? fetch;

  let directBlockedOrFailed = false;
  let directReason = 'Direct fetch failed';

  try {
    const res = await fetchFn(normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      cache: 'no-store',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'he-IL,he;q=0.9,en-US;q=0.8,en;q=0.7',
      },
      signal: AbortSignal.timeout(8000),
    });

    if (res.status === 404 || res.status === 410) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: `HTTP ${res.status}`,
      };
    }

    const finalUrl = res.url || normalizedUrl;
    if (res.ok && isGenericCareersRedirect(normalizedUrl, finalUrl)) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: `Redirected to generic page (${finalUrl})`,
      };
    }

    if (res.ok) {
      const body = await res.text();
      const markdown = cleanScrapedMarkdown(
        /<html|<body|<div/i.test(body) ? htmlToMarkdown(body, finalUrl) : body,
        25000,
      );
      const blocked = detectBotBlock(markdown);
      if (!blocked && markdown.length >= 40) {
        const closedLabel = detectClosedJobReason(markdown);
        if (closedLabel) {
          return {
            alive: false,
            reason: 'Job closed/expired',
            detail: closedLabel,
          };
        }
        return { alive: true, markdown, finalUrl };
      }
      directBlockedOrFailed = true;
      directReason = blocked || 'Insufficient direct HTML content';
    } else {
      directBlockedOrFailed = true;
      directReason = `HTTP ${res.status}`;
    }
  } catch (err) {
    directBlockedOrFailed = true;
    directReason = err instanceof Error ? err.message : 'Direct fetch error';
  }

  if (!directBlockedOrFailed) {
    return { alive: 'unknown', reason: directReason };
  }

  // Fallback to Jina Reader (critical for Cloudflare-protected boards like SQLink)
  try {
    const jinaHeaders: Record<string, string> = {
      Accept: 'text/markdown',
      'X-Return-Format': 'markdown',
    };
    if (process.env.JINA_API_KEY) {
      jinaHeaders.Authorization = `Bearer ${process.env.JINA_API_KEY}`;
    }

    const jinaRes = await fetchFn(`https://r.jina.ai/${normalizedUrl}`, {
      method: 'GET',
      headers: jinaHeaders,
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    });

    if (jinaRes.status === 404 || jinaRes.status === 410) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: `HTTP ${jinaRes.status}`,
      };
    }

    if (!jinaRes.ok) {
      return {
        alive: 'unknown',
        reason: `Jina HTTP ${jinaRes.status} (${directReason})`,
      };
    }

    const rawText = await jinaRes.text();
    const targetErrStatus = detectJinaTargetErrorStatus(rawText);
    if (targetErrStatus === 404 || targetErrStatus === 410) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: `Target HTTP ${targetErrStatus}`,
      };
    }

    const finalUrl = extractJinaFinalUrl(rawText, normalizedUrl);
    if (isGenericCareersRedirect(normalizedUrl, finalUrl)) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: `Redirected to generic page (${finalUrl})`,
      };
    }

    const cleaned = cleanScrapedMarkdown(rawText, 25000);
    const jinaBlocked = detectBotBlock(cleaned);
    if (jinaBlocked || cleaned.length < 40) {
      return {
        alive: 'unknown',
        reason: jinaBlocked || directReason,
      };
    }

    const closedLabel = detectClosedJobReason(cleaned);
    if (closedLabel) {
      return {
        alive: false,
        reason: 'Job closed/expired',
        detail: closedLabel,
      };
    }

    return { alive: true, markdown: cleaned, finalUrl };
  } catch (err) {
    return {
      alive: 'unknown',
      reason: err instanceof Error ? err.message : directReason,
    };
  }
}

