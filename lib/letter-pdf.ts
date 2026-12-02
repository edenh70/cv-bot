import JSZip from 'jszip';
import {
  CvValidationError,
  LEAKAGE_PATTERN,
  validatePdfBinary,
} from './cv-validator';
import { validateDocxBinary } from './docx-template';
import { convertDocxToPdf, type DocxToPdfConverter } from './docx-to-pdf';
import type { CvLanguage, LetterDocType } from './types';

export const BANNED_SLOP_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bi am writing to express\b/i, label: 'I am writing to express' },
  { pattern: /\bkeen interest\b/i, label: 'keen interest' },
  { pattern: /\bthrilled to apply\b/i, label: 'thrilled to apply' },
  { pattern: /\bexcited to apply\b/i, label: 'excited to apply' },
  { pattern: /\bdynamic environment\b/i, label: 'dynamic environment' },
  { pattern: /\bsynerg(?:y|ies|ize)\b/i, label: 'synergy' },
  { pattern: /\bleveraging my extensive\b/i, label: 'leveraging my extensive' },
  { pattern: /\bextensive background\b/i, label: 'extensive background' },
  { pattern: /\bproven track record\b/i, label: 'proven track record' },
  { pattern: /\bhit the ground running\b/i, label: 'hit the ground running' },
  { pattern: /\binvaluable asset\b/i, label: 'invaluable asset' },
  { pattern: /\bdelve\b/i, label: 'delve' },
  { pattern: /\btapestry\b/i, label: 'tapestry' },
  { pattern: /\bpassionate professional\b/i, label: 'passionate professional' },
  { pattern: /בהתרגשות רבה/, label: 'בהתרגשות רבה' },
  { pattern: /בסביבה דינמית/, label: 'בסביבה דינמית' },
  { pattern: /בעל תשוקה עזה/, label: 'בעל תשוקה עזה' },
  { pattern: /נכס יקר ערך/, label: 'נכס יקר ערך' },
  { pattern: /סינרגיה/, label: 'סינרגיה' },
  { pattern: /הזדמנות פז/, label: 'הזדמנות פז' },
];

const HEBREW_CHAR_REGEX = /[\u0590-\u05EA]/;
const LATIN_TECH_PHRASE_REGEX =
  /([A-Za-z0-9][A-Za-z0-9+.#/_&-]*(?:\s+[A-Za-z0-9][A-Za-z0-9+.#/_&-]*)*)/g;

export interface LetterValidationResult {
  valid: boolean;
  errors: string[];
  slopMatches: string[];
}

export function validateLetterContent(params: {
  coverLetter: string;
  personalNote: string;
  language: CvLanguage;
}): LetterValidationResult {
  const errors: string[] = [];
  const slopMatches: string[] = [];

  const cover = (params.coverLetter ?? '').trim();
  const note = (params.personalNote ?? '').trim();

  if (cover.length < 80) {
    errors.push('Cover letter is too short.');
  } else if (cover.length > 2200) {
    errors.push(`Cover letter (${cover.length} chars) exceeds 2200 chars.`);
  }

  if (note.length < 30) {
    errors.push('Personal note is too short.');
  } else if (note.length > 700) {
    errors.push(`Personal note (${note.length} chars) exceeds 700 chars.`);
  }

  const combined = `${cover}\n${note}`;
  const leakageMatch = combined.match(LEAKAGE_PATTERN);
  if (leakageMatch) {
    errors.push(`Disallowed placeholder or leakage detected: "${leakageMatch[0]}".`);
  }

  if (params.language === 'he') {
    if (!HEBREW_CHAR_REGEX.test(cover) || !HEBREW_CHAR_REGEX.test(note)) {
      errors.push('Hebrew cover letter and personal note must be written in Hebrew.');
    }
  }

  for (const { pattern, label } of BANNED_SLOP_PATTERNS) {
    if (pattern.test(combined)) {
      slopMatches.push(label);
    }
  }

  if (slopMatches.length > 0) {
    errors.push(`Generic AI clichés detected: ${slopMatches.join(', ')}`);
  }

  return {
    valid: errors.length === 0,
    errors,
    slopMatches,
  };
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildTextRunsXml(
  text: string,
  options: {
    isRtl: boolean;
    sizeHalfPt: number;
    colorHex?: string;
    bold?: boolean;
  },
): string {
  const { isRtl, sizeHalfPt, colorHex = '1E293B', bold = false } = options;
  const baseRPrInner = [
    `<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/>`,
    bold ? '<w:b/><w:bCs/>' : '',
    `<w:color w:val="${colorHex}"/>`,
    `<w:sz w:val="${sizeHalfPt}"/><w:szCs w:val="${sizeHalfPt}"/>`,
  ]
    .filter(Boolean)
    .join('');

  if (!isRtl) {
    return `<w:r><w:rPr>${baseRPrInner}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  }

  const rtlRPr = `<w:rPr>${baseRPrInner}<w:rtl/></w:rPr>`;
  const ltrRPr = `<w:rPr>${baseRPrInner}</w:rPr>`;

  const segments: Array<{ text: string; isLtr: boolean }> = [];
  let lastIndex = 0;
  LATIN_TECH_PHRASE_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LATIN_TECH_PHRASE_REGEX.exec(text)) !== null) {
    const phrase = match[1];
    if (!/[A-Za-z0-9]/.test(phrase)) continue;
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), isLtr: false });
    }
    segments.push({ text: phrase, isLtr: true });
    lastIndex = match.index + phrase.length;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), isLtr: false });
  }

  if (segments.length === 0) {
    return `<w:r>${rtlRPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  }

  return segments
    .filter((s) => s.text.length > 0)
    .map(
      (s) =>
        `<w:r>${s.isLtr ? ltrRPr : rtlRPr}<w:t xml:space="preserve">${escapeXml(s.text)}</w:t></w:r>`,
    )
    .join('');
}

function buildParagraphXml(
  text: string,
  options: {
    isRtl: boolean;
    sizeHalfPt?: number;
    colorHex?: string;
    bold?: boolean;
    spaceAfterTwips?: number;
    lineTwips?: number;
    bottomBorder?: boolean;
  },
): string {
  const {
    isRtl,
    sizeHalfPt = 21,
    colorHex = '1E293B',
    bold = false,
    spaceAfterTwips = 140,
    lineTwips = 276,
    bottomBorder = false,
  } = options;

  const pPrParts = [
    isRtl ? '<w:bidi/>' : '',
    `<w:spacing w:before="0" w:after="${spaceAfterTwips}" w:line="${lineTwips}" w:lineRule="auto"/>`,
    bottomBorder
      ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="8" w:color="CBD5E1"/></w:pBdr>'
      : '',
    `<w:jc w:val="${isRtl ? 'right' : 'left'}"/>`,
  ]
    .filter(Boolean)
    .join('');

  const runsXml = buildTextRunsXml(text, {
    isRtl,
    sizeHalfPt,
    colorHex,
    bold,
  });

  return `<w:p><w:pPr>${pPrParts}</w:pPr>${runsXml}</w:p>`;
}

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const ROOT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOC_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/>
        <w:sz w:val="21"/>
        <w:szCs w:val="21"/>
      </w:rPr>
    </w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
</w:styles>`;

/**
 * Builds a clean, minimal 1-page `.docx` archive for a Cover Letter or Personal Note,
 * with native RTL `<w:bidi/>` / `<w:rtl/>` support for Hebrew and LTR runs for tech keywords.
 */
export async function buildLetterDocxBuffer(params: {
  docType: LetterDocType;
  language: CvLanguage;
  bodyText: string;
  candidateName: string;
  contactLine?: string;
  company: string;
  title: string;
  dateLabel?: string;
}): Promise<Buffer> {
  const isRtl = params.language === 'he';
  const candidateName =
    params.candidateName.trim() || (isRtl ? 'עדן חדד' : 'Eden Hadad');
  const contactLine =
    params.contactLine?.trim() ||
    (isRtl
      ? 'גבעתיים | edenhadad70@gmail.com | 054-9451235'
      : "Giv'atayim, Israel | edenhadad70@gmail.com | 054-9451235");

  const dateStr =
    params.dateLabel ||
    new Intl.DateTimeFormat(isRtl ? 'he-IL' : 'en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(new Date());

  const contextLabel =
    params.docType === 'cover_letter'
      ? isRtl
        ? `מכתב מקדים | ${params.title} — ${params.company}`
        : `Application: ${params.title} — ${params.company}`
      : isRtl
        ? `הערה אישית למגייס/ת | ${params.title} — ${params.company}`
        : `Personal Note | ${params.title} — ${params.company}`;

  const paragraphsXml: string[] = [
    buildParagraphXml(candidateName, {
      isRtl,
      sizeHalfPt: 32,
      colorHex: '003366',
      bold: true,
      spaceAfterTwips: 40,
      lineTwips: 260,
    }),
    buildParagraphXml(contactLine, {
      isRtl,
      sizeHalfPt: 18,
      colorHex: '475569',
      spaceAfterTwips: 160,
      lineTwips: 240,
      bottomBorder: true,
    }),
    buildParagraphXml(dateStr, {
      isRtl,
      sizeHalfPt: 19,
      colorHex: '64748B',
      spaceAfterTwips: 60,
      lineTwips: 240,
    }),
    buildParagraphXml(contextLabel, {
      isRtl,
      sizeHalfPt: 21,
      colorHex: '0F172A',
      bold: true,
      spaceAfterTwips: 220,
      lineTwips: 260,
    }),
  ];

  const blocks = params.bodyText
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    lines.forEach((line, idx) => {
      const isLastLineInBlock = idx === lines.length - 1;
      paragraphsXml.push(
        buildParagraphXml(line, {
          isRtl,
          sizeHalfPt: 21,
          colorHex: '1E293B',
          spaceAfterTwips: isLastLineInBlock ? 160 : 40,
          lineTwips: 280,
        }),
      );
    });
  }

  // A4 page (11906 x 16838 twips) with balanced 0.75in (1080 twips) margins
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${paragraphsXml.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/>
      ${isRtl ? '<w:bidi/>' : ''}
    </w:sectPr>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
  zip.file('_rels/.rels', ROOT_RELS_XML);
  zip.file('word/_rels/document.xml.rels', DOC_RELS_XML);
  zip.file('word/styles.xml', STYLES_XML);
  zip.file('word/document.xml', documentXml);

  const docxBuffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  });

  const check = await validateDocxBinary(docxBuffer);
  if (!check.valid) {
    throw new Error(`Generated letter .docx invalid: ${check.errors.join('; ')}`);
  }

  return docxBuffer;
}

/**
 * Generates a strictly 1-page PDF for a Cover Letter or Personal Note
 * using the configured pixel-exact DOCX-to-PDF converter (ConvertAPI / Gotenberg / CloudConvert).
 */
export async function generateLetterPdfBuffer(params: {
  docType: LetterDocType;
  language: CvLanguage;
  bodyText: string;
  candidateName: string;
  contactLine?: string;
  company: string;
  title: string;
  convertDocxToPdfFn?: DocxToPdfConverter;
}): Promise<Buffer> {
  const docxBuffer = await buildLetterDocxBuffer(params);
  const convertFn = params.convertDocxToPdfFn ?? convertDocxToPdf;
  const pdfBuffer = await convertFn(
    docxBuffer,
    `${params.docType}_${params.language}.docx`,
  );

  const check = await validatePdfBinary(pdfBuffer);
  if (!check.valid) {
    throw new CvValidationError(check.errors);
  }

  return pdfBuffer;
}
