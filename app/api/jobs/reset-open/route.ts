import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isAuthenticated, isCronAuthorized } from '@/lib/auth';
import { resetOpenJobsBatch } from '@/lib/job-reset';

export const dynamic = 'force-dynamic';
export const maxDuration = 180;

const resetOpenSchema = z.object({
  jobIds: z.array(z.string().uuid()).max(100).optional(),
  batchSize: z.coerce.number().int().min(1).max(5).optional(),
  dryRun: z.boolean().optional(),
});

export async function POST(request: Request) {
  try {
    const authorized =
      (await isAuthenticated()) || isCronAuthorized(request);

    if (!authorized) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const rawBody = await request.json().catch(() => ({}));
    const parsed = resetOpenSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid reset parameters.' },
        { status: 400 },
      );
    }

    const result = await resetOpenJobsBatch({
      jobIds: parsed.data.jobIds,
      batchSize: parsed.data.batchSize ?? 3,
      dryRun: parsed.data.dryRun ?? false,
    });

    return NextResponse.json(result);
  } catch (error) {
    console.error('[api/jobs/reset-open POST] Error:', error);
    const message =
      error instanceof Error ? error.message : 'Failed to reset open jobs.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

