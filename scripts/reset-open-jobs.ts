import fs from 'node:fs';
import path from 'node:path';
import { resetOpenJobsBatch } from '../lib/job-reset';

function loadEnvFile(filename: string) {
  const fullPath = path.resolve(process.cwd(), filename);
  if (!fs.existsSync(fullPath)) return;
  const content = fs.readFileSync(fullPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvFile('.env.local');
  loadEnvFile('.env');

  const dryRun = process.argv.includes('--dry-run');
  console.log(
    `[reset-open-jobs] Starting${dryRun ? ' (DRY RUN)' : ''}...`,
  );

  let targetIds: string[] | undefined;
  let round = 0;

  while (round < 50) {
    round += 1;
    const res = await resetOpenJobsBatch({
      jobIds: targetIds,
      batchSize: 3,
      dryRun,
    });

    console.log(
      `Batch ${round}: processed=${res.processed}, rebuilt=${res.rebuilt.length}, archived=${res.archived.length}, skippedMissingTemplate=${res.skippedMissingTemplate.length}, errors=${res.errors.length}, remaining=${res.remainingJobIds.length}`,
    );

    for (const item of res.archived) {
      console.log(`  ARCHIVED: ${item.company} — ${item.title} (${item.reason})`);
    }
    for (const item of res.rebuilt) {
      console.log(`  REBUILT [${item.language?.toUpperCase()}]: ${item.company} — ${item.title}`);
    }
    for (const item of res.skippedMissingTemplate) {
      console.log(`  SKIPPED [${item.language?.toUpperCase()}]: ${item.company} — ${item.title} (${item.reason})`);
    }
    for (const item of res.errors) {
      console.error(`  ERROR: ${item.company} — ${item.title}: ${item.error}`);
    }

    if (res.remainingJobIds.length === 0 || res.processed === 0) {
      break;
    }
    targetIds = res.remainingJobIds;
  }

  console.log('[reset-open-jobs] Done.');
}

main().catch((err) => {
  console.error('[reset-open-jobs] Fatal error:', err);
  process.exit(1);
});

