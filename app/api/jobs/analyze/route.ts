import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthenticated } from '@/lib/auth';
import { MissingLanguageTemplateError } from '@/lib/master-cv-store';
import { analyzeRawJobText, analyzeSingleJobUrl } from '@/lib/pipeline';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const urlAnalyzeSchema = z.object({
  mode: z.literal('url').optional(),
  url: z.string().trim().min(5, 'Please paste a valid job posting URL.'),
  company: z.string().trim().max(120).optional(),
  title: z.string().trim().max(160).optional(),
});

const textAnalyzeSchema = z.object({
  mode: z.literal('text'),
  rawText: z
    .string()
    .trim()
    .min(40, 'Please paste at least 40 characters of the job description.')
    .max(30000),
  company: z.string().trim().max(120).optional(),
  title: z.string().trim().max(160).optional(),
  url: z.string().trim().max(1000).optional(),
});

const analyzeRequestSchema = z.union([textAnalyzeSchema, urlAnalyzeSchema]);

export async function POST(request: Request) {
  try {
    if (!(await isAuthenticated())) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = analyzeRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid job submission.' },
        { status: 400 },
      );
    }

    const result =
      parsed.data.mode === 'text'
        ? await analyzeRawJobText({
            rawText: parsed.data.rawText,
            companyHint: parsed.data.company,
            titleHint: parsed.data.title,
            optionalUrl: parsed.data.url,
          })
        : await analyzeSingleJobUrl(parsed.data.url, {
            companyHint: parsed.data.company,
            titleHint: parsed.data.title,
          });

    return NextResponse.json(result, {
      status: result.alreadyExisted ? 200 : 201,
    });
  } catch (error) {
    console.error('[api/jobs/analyze POST] Error:', error);
    if (error instanceof MissingLanguageTemplateError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message =
      error instanceof Error ? error.message : 'Failed to analyze job.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
