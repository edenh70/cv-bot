import type { CvLanguage } from './types';

export const HEBREW_CHAR_REGEX = /[\u0590-\u05EA]/;

const TECH_TERMS = new Set([
  'sql',
  'python',
  'r',
  'bi',
  'power',
  'tableau',
  'looker',
  'bigquery',
  'snowflake',
  'aws',
  'gcp',
  'azure',
  'etl',
  'elt',
  'airflow',
  'dbt',
  'spark',
  'pyspark',
  'excel',
  'vba',
  'dax',
  'kpi',
  'kpis',
  'ab',
  'ml',
  'ai',
  'llm',
  'llms',
  'saas',
  'b2b',
  'b2c',
  'crm',
  'erp',
  'api',
  'apis',
  'git',
  'docker',
  'kubernetes',
  'jira',
  'confluence',
  'pandas',
  'numpy',
  'scikit',
  'xgboost',
  'ga4',
  'amplitude',
  'mixpanel',
  'segment',
  'redshift',
  'postgresql',
  'postgres',
  'mysql',
  'mongodb',
  'nosql',
  'json',
  'data',
  'analyst',
  'analytics',
  'senior',
  'junior',
  'product',
  'business',
  'intelligence',
  'marketing',
  'growth',
  'risk',
  'fraud',
  'operations',
  'finance',
  'scientist',
  'science',
  'engineer',
  'engineering',
  'dashboard',
  'dashboards',
  'reporting',
  'cohort',
  'funnel',
  'retention',
  'churn',
  'ltv',
  'cac',
  'roi',
  'sla',
  'rfm',
  'cloud',
  'hybrid',
  'remote',
  'full',
  'time',
  'tel',
  'aviv',
]);

export function containsHebrew(text: string): boolean {
  return HEBREW_CHAR_REGEX.test(text);
}

function stripNoiseForLanguageDetection(raw: string): string {
  return raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/[^\s)]+/gi, ' ')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Classifies a job description (with optional title) as Hebrew ('he') or English ('en').
 * Handles Israeli tech job descriptions accurately: Hebrew prose mixed with
 * English technical keywords (SQL, Python, Power BI, BigQuery, etc.) is classified as 'he',
 * while English postings with minor Hebrew site chrome/headers remain 'en'.
 */
export function detectJobLanguage(text: string, title?: string): CvLanguage {
  const cleanedBody = stripNoiseForLanguageDetection(text || '');
  const cleanedTitle = stripNoiseForLanguageDetection(title || '');

  const hebrewChars = (cleanedBody.match(/[\u0590-\u05EA]/g) ?? []).length;
  const latinChars = (cleanedBody.match(/[A-Za-z]/g) ?? []).length;

  const hebrewWords = (cleanedBody.match(/[\u0590-\u05EA]{2,}/g) ?? []).length;
  const latinWordTokens = cleanedBody.match(/[A-Za-z]{2,}/g) ?? [];
  const nonTechEnglishWords = latinWordTokens.filter(
    (w) => !TECH_TERMS.has(w.toLowerCase()),
  ).length;

  const titleHebrewWords = (cleanedTitle.match(/[\u0590-\u05EA]{2,}/g) ?? []).length;
  const titleNonTechEnglishWords = (cleanedTitle.match(/[A-Za-z]{2,}/g) ?? []).filter(
    (w) => !TECH_TERMS.has(w.toLowerCase()),
  ).length;

  const proseTotal = hebrewWords + nonTechEnglishWords;
  const hebrewProseRatio = proseTotal > 0 ? hebrewWords / proseTotal : 0;
  const totalAlphaChars = hebrewChars + latinChars;
  const hebrewCharRatio = totalAlphaChars > 0 ? hebrewChars / totalAlphaChars : 0;

  if (
    titleHebrewWords >= 2 &&
    !(hebrewWords < 8 && nonTechEnglishWords > 80) &&
    titleHebrewWords >= titleNonTechEnglishWords
  ) {
    return 'he';
  }

  if (hebrewWords >= 12 && hebrewProseRatio >= 0.35) {
    return 'he';
  }

  if (hebrewWords >= 5 && hebrewProseRatio >= 0.5) {
    return 'he';
  }

  if (proseTotal < 15 && hebrewChars >= 4 && hebrewCharRatio >= 0.3) {
    return 'he';
  }

  if (
    proseTotal === 0 &&
    titleHebrewWords > 0 &&
    titleHebrewWords >= titleNonTechEnglishWords
  ) {
    return 'he';
  }

  return 'en';
}

