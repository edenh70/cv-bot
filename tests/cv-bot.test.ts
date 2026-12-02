import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { CV_LIMITS, sanitizeTailoredCV } from '../lib/cv-schema';
import {
  extractDocxInfo,
  extractTailorableBlocksFromDocx,
  patchDocxWithReplacements,
  sanitizeSurgicalReplacements,
} from '../lib/docx-template';
import {
  buildAndValidateTemplateCv,
  CV_PDF_BOUNDS,
  CvValidationError,
  validatePdfBinary,
  validateTailoredCvContent,
} from '../lib/cv-validator';
import {
  DEFAULT_GOOGLE_SHEET_URL,
  extractSourcesFromSheetRows,
  parseCsv,
  toGoogleSheetCsvUrl,
} from '../lib/google-sheet';
import {
  cleanScrapedMarkdown,
  detectBotBlock,
  extractNavigationFromMarkdown,
  htmlToMarkdown,
  normalizeAndValidateUrl,
} from '../lib/jina';
import { prioritizeSourcesByPrompt } from '../lib/pipeline';
import { analyzeRawJobText } from '../lib/pipeline';
import { getDefaultMasterCvTemplate, MASTER_CV } from '../lib/master-cv';
import { detectJobLanguage } from '../lib/language';
import { fetchGoogleDocAsDocx, parseGoogleDocId } from '../lib/google-docs';
import {
  checkJobLiveness,
  detectClosedJobReason,
  isGenericCareersRedirect,
} from '../lib/job-liveness';
import { resetOpenJobsBatch, retailorJobRow } from '../lib/job-reset';
import {
  buildLetterDocxBuffer,
  generateLetterPdfBuffer,
  validateLetterContent,
} from '../lib/letter-pdf';
import {
  extractGeminiRetryDelaySeconds,
  formatGeminiError,
} from '../lib/gemini';
import type { JobRecord, SourceRecord, TailoredCV, TailoringDiffMap } from '../lib/types';

function makeValidMasterTailoredCv(): TailoredCV {
  return {
    summary: MASTER_CV.defaultSummary,
    experience: MASTER_CV.experience.map((e) => ({
      role: e.role,
      company: e.company,
      period: e.period,
      bullets: [...e.bullets] as [string, string, string],
    })) as TailoredCV['experience'],
    toolbox: MASTER_CV.defaultToolbox.map((t) => ({ ...t })) as TailoredCV['toolbox'],
    education: [...MASTER_CV.education],
  };
}

async function makeTestPdfBuffer(pages: number): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const page = doc.addPage([595, 842]);
    for (let line = 0; line < 35; line++) {
      page.drawText(
        `Eden Hadad Senior Data Analyst SQL Python BigQuery Line ${line} Page ${i + 1} `.repeat(3),
        { x: 30, y: 800 - line * 20, size: 9, font },
      );
    }
  }
  return Buffer.from(await doc.save({ useObjectStreams: false }));
}

async function makeSampleDocxFixture(): Promise<{
  buffer: Buffer;
  master: TailoredCV;
  summary: string;
  bullet: string;
  toolboxItems: string;
}> {
  const summary =
    'Data Analyst with a B.Sc. in Industrial Engineering and 5+ years of experience driving product optimization and revenue growth.';
  const bullet =
    'Built Tableau/Power BI dashboards, custom analytics tools, and XGBoost churn/LTV models for clients, automating SQL reporting and lifting conversions by up to 18%.';
  const toolboxItems =
    'SQL (PostgreSQL, BigQuery), Excel, Tableau, Power BI, A/B Testing, Statistics.';

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:jc w:val="left"/></w:pPr><w:r><w:rPr><w:color w:val="1B4965"/><w:b/></w:rPr><w:t>Eden Hadad</w:t></w:r></w:p>
    <w:p><w:r><w:t>Senior Data Analyst | Giv'atayim, Israel | edenhadad70@gmail.com | </w:t></w:r><w:hyperlink r:id="rId1"><w:r><w:t>LinkedIn</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:r><w:t>${summary}</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>PROFESSIONAL EXPERIENCE</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Senior Data &amp; AI Analyst | Independent Consultant | Mar 2023 – Present</w:t></w:r></w:p>
    <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t>${bullet}</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>EDUCATION</w:t></w:r></w:p>
    <w:p><w:r><w:t>B.Sc. Industrial Engineering &amp; Management | Ben-Gurion University (2016–2020)</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>TECHNICAL TOOLBOX</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>Analytics &amp; BI:</w:t></w:r><w:r><w:rPr><w:sz w:val="19"/></w:rPr><w:t> ${toolboxItems}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('word/document.xml', docXml);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });

  const info = await extractDocxInfo(buffer);
  const master: TailoredCV = {
    name: 'Eden Hadad',
    title: 'Senior Data Analyst',
    contactLine: "Giv'atayim, Israel | edenhadad70@gmail.com | LinkedIn",
    summary,
    experience: [
      {
        role: 'Senior Data & AI Analyst',
        company: 'Independent Consultant',
        period: 'Mar 2023 – Present',
        bullets: [bullet],
      },
    ],
    education: [
      'B.Sc. Industrial Engineering & Management | Ben-Gurion University (2016–2020)',
    ],
    toolbox: [{ category: 'Analytics & BI', items: toolboxItems }],
    layout: info.layout,
  };

  return { buffer, master, summary, bullet, toolboxItems };
}

test('sanitizeTailoredCV clamps oversized fields and locks companies & periods to MASTER_CV', () => {
  const longText =
    'Analyzed multi-terabyte product telemetry datasets and constructed resilient predictive pipelines across enterprise cloud clusters with SQL Python Airflow '.repeat(
      4,
    );
  const sanitized = sanitizeTailoredCV({
    summary: longText,
    experience: [1, 2, 3, 4].map((i) => ({
      role: `Very Long Hallucinated Role Title ${i} With Extra Unnecessary Suffix Words`,
      company: `Fake Company ${i}`,
      period: '2099 - 2100',
      bullets: [longText, longText, longText, longText],
    })),
    toolbox: [1, 2, 3, 4, 5].map((i) => ({
      category: `Category Name Number ${i} Too Long`,
      items: longText,
    })),
    education: [longText, longText, longText],
  });

  assert.ok(sanitized.summary.length <= CV_LIMITS.SUMMARY_MAX);
  assert.equal(sanitized.experience.length, 3);
  assert.equal(sanitized.experience[0].company, MASTER_CV.experience[0].company);
  assert.equal(sanitized.experience[1].company, MASTER_CV.experience[1].company);
  assert.equal(sanitized.experience[2].company, MASTER_CV.experience[2].company);
  assert.equal(sanitized.experience[0].period, MASTER_CV.experience[0].period);
});

test('validateTailoredCvContent rejects hallucinated companies, LLM leakage, non-Hebrew summary, and invalid scores', () => {
  const badCompanyCv = makeValidMasterTailoredCv();
  badCompanyCv.experience[1].company = 'Google DeepMind Fake';
  const resCompany = validateTailoredCvContent(
    badCompanyCv,
    undefined,
    getDefaultMasterCvTemplate(),
  );
  assert.equal(resCompany.valid, false);
  assert.ok(resCompany.errors.some((e) => e.includes('does not match Master CV')));

  const leakageCv = makeValidMasterTailoredCv();
  leakageCv.summary =
    'Here is your tailored CV summary for [INSERT COMPANY] with SQL, Python, and Tableau.';
  const resLeak = validateTailoredCvContent(leakageCv);
  assert.equal(resLeak.valid, false);
  assert.ok(resLeak.errors.some((e) => e.includes('leakage')));

  const validCv = makeValidMasterTailoredCv();
  const resBadMeta = validateTailoredCvContent(validCv, {
    match_score: 15,
    summary_hebrew: 'English only without any Hebrew characters at all',
    changes_made: 'ok',
  });
  assert.equal(resBadMeta.valid, false);
  assert.ok(resBadMeta.errors.length >= 3);
});

test('validatePdfBinary uses pdf-lib to verify strictly 1-page PDFs and reject 2-page/corrupt PDFs', async () => {
  assert.equal((await validatePdfBinary(Buffer.alloc(0))).valid, false);
  assert.equal(
    (await validatePdfBinary(Buffer.from('<html>not a pdf</html>'))).valid,
    false,
  );

  const onePagePdf = await makeTestPdfBuffer(1);
  const resOnePage = await validatePdfBinary(onePagePdf);
  assert.equal(resOnePage.valid, true);
  assert.equal(resOnePage.pageCount, 1);

  const twoPagePdf = await makeTestPdfBuffer(2);
  const resTwoPage = await validatePdfBinary(twoPagePdf);
  assert.equal(resTwoPage.valid, false);
  assert.equal(resTwoPage.pageCount, 2);
  assert.ok(resTwoPage.errors.some((e) => e.includes('Exceeded 1 page')));
});

test('extractTailorableBlocksFromDocx excludes headers, hyperlinks, companies, dates, and education', async () => {
  const { buffer, master } = await makeSampleDocxFixture();
  const blocks = await extractTailorableBlocksFromDocx(buffer, master);

  assert.equal(blocks.length, 3);
  assert.deepEqual(
    blocks.map((b) => b.section),
    ['summary', 'bullet', 'toolbox'],
  );
  const joined = blocks.map((b) => b.originalText).join(' | ');
  assert.equal(joined.includes('Eden Hadad'), false);
  assert.equal(joined.includes('LinkedIn'), false);
  assert.equal(joined.includes('Ben-Gurion'), false);
  assert.equal(joined.includes('Mar 2023'), false);
});

test('sanitizeSurgicalReplacements enforces tailored_text.length <= original_text.length and preserves Category: prefixes', async () => {
  const { buffer, master, summary, toolboxItems } =
    await makeSampleDocxFixture();
  const blocks = await extractTailorableBlocksFromDocx(buffer, master);
  const fullToolbox = `Analytics & BI: ${toolboxItems}`;

  const { replacements, droppedTooLong } = sanitizeSurgicalReplacements(
    [
      {
        original_text: summary,
        tailored_text:
          'Data Analyst with a B.Sc. in Industrial Engineering and 5+ years driving SaaS product funnels and growth.',
      },
      {
        original_text: master.experience[0].bullets[0],
        tailored_text: `${master.experience[0].bullets[0]} Plus 50 extra characters that definitely overflow!`,
      },
      {
        original_text: fullToolbox,
        tailored_text: 'A/B Testing, SQL (PostgreSQL, BigQuery), Tableau.',
      },
    ],
    blocks,
  );

  assert.equal(droppedTooLong.length, 1);
  assert.ok(replacements[summary]);
  assert.ok(replacements[summary].length <= summary.length);
  assert.ok(
    replacements[fullToolbox].startsWith('Analytics & BI: '),
  );
  assert.ok(replacements[fullToolbox].length <= fullToolbox.length);
});

test('patchDocxWithReplacements preserves hyperlinks, bold prefixes, PK zip header, and untouched paragraphs byte-for-byte', async () => {
  const { buffer, master, summary, bullet, toolboxItems } =
    await makeSampleDocxFixture();
  const fullToolbox = `Analytics & BI: ${toolboxItems}`;

  const diffs: TailoringDiffMap = {
    [summary]:
      'Data Analyst with a B.Sc. in Industrial Engineering and 5+ years driving SaaS funnels and growth.',
    [fullToolbox]:
      'Analytics & BI: A/B Testing, SQL (PostgreSQL, BigQuery), Tableau, Power BI.',
  };

  const { docxBuffer, appliedCount } = await patchDocxWithReplacements(
    buffer,
    diffs,
  );
  assert.equal(appliedCount, 2);
  assert.equal(docxBuffer[0], 0x50);
  assert.equal(docxBuffer[1], 0x4b);

  const patchedZip = await JSZip.loadAsync(docxBuffer);
  const patchedXml = await patchedZip.file('word/document.xml')!.async('string');

  assert.ok(patchedXml.includes('<w:hyperlink r:id="rId1">'));
  assert.ok(patchedXml.includes('<w:numId w:val="1"/>'));
  assert.ok(patchedXml.includes('driving SaaS funnels and growth'));
  assert.ok(
    patchedXml.includes(
      '<w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Analytics &amp; BI:</w:t>',
    ),
  );

  const mammothText = (await mammoth.extractRawText({ buffer: docxBuffer })).value;
  assert.ok(mammothText.includes(bullet));
  assert.ok(mammothText.includes('B.Sc. Industrial Engineering'));
});

test('buildAndValidateTemplateCv auto-recovers from 2-page PDF on retry and hard-blocks failed_validation if still >1 page', async () => {
  const { buffer, master, summary } = await makeSampleDocxFixture();
  const allowedBlocks = await extractTailorableBlocksFromDocx(buffer, master);
  const onePagePdf = await makeTestPdfBuffer(1);
  const twoPagePdf = await makeTestPdfBuffer(2);

  const initialDiffs: TailoringDiffMap = {
    [summary]:
      'Data Analyst with a B.Sc. in Industrial Engineering and 5+ years of experience driving product growth.',
  };

  // Scenario 1: 2 pages -> auto-shorten retry -> 1 page (passes!)
  let callCount = 0;
  const recovered = await buildAndValidateTemplateCv({
    originalDocxBuffer: buffer,
    masterTemplate: master,
    allowedBlocks,
    replacements: initialDiffs,
    convertDocxToPdfFn: async () => {
      callCount += 1;
      return callCount === 1 ? twoPagePdf : onePagePdf;
    },
    shortenReplacementsFn: async () => ({
      [summary]: 'Data Analyst with 5+ years driving product growth and SQL analytics.',
    }),
  });

  assert.equal(callCount, 2);
  assert.equal(recovered.ok, true);
  assert.equal(recovered.status, 'pending_review');
  if (recovered.ok) {
    assert.equal(recovered.pageCount, 1);
    assert.equal(recovered.docxBuffer[0], 0x50);
    assert.ok(recovered.pdfBuffer.subarray(0, 5).toString('latin1').startsWith('%PDF-'));
  }

  // Scenario 2: 2 pages even after retry -> hard block failed_validation
  const blocked = await buildAndValidateTemplateCv({
    originalDocxBuffer: buffer,
    masterTemplate: master,
    allowedBlocks,
    replacements: initialDiffs,
    convertDocxToPdfFn: async () => twoPagePdf,
    shortenReplacementsFn: async () => ({
      [summary]: 'Data Analyst with 5+ years driving product growth.',
    }),
  });

  assert.equal(blocked.ok, false);
  assert.equal(blocked.status, 'failed_validation');
  assert.equal(blocked.validationError, 'Exceeded 1 page');
  assert.equal(blocked.pageCount, 2);
});

test('buildAndValidateTemplateCv throws CvValidationError when replacements contain LLM leakage', async () => {
  const { buffer, master, summary } = await makeSampleDocxFixture();
  const allowedBlocks = await extractTailorableBlocksFromDocx(buffer, master);

  await assert.rejects(
    () =>
      buildAndValidateTemplateCv({
        originalDocxBuffer: buffer,
        masterTemplate: master,
        allowedBlocks,
        replacements: {
          [summary]: 'TODO [INSERT COMPANY] Data Analyst SQL',
        },
        convertDocxToPdfFn: async () => makeTestPdfBuffer(1),
      }),
    (err: unknown) => err instanceof CvValidationError && err.reasons.length > 0,
  );
});

test('Google Sheet parser handles BOM, quoted commas, inactive rows, duplicates, and unsafe URLs', () => {
  assert.equal(
    toGoogleSheetCsvUrl(DEFAULT_GOOGLE_SHEET_URL),
    'https://docs.google.com/spreadsheets/d/1i4-O4tu2GXdPHHcxF8A5SqnwW9xQUoetffVSWYyTBTo/export?format=csv&gid=0',
  );

  const csv = [
    '\uFEFFCompany,URL,Active',
    '"Similarweb, Ltd",https://job-boards.greenhouse.io/similarweb,TRUE',
    'DuplicateSimilarweb,https://job-boards.greenhouse.io/similarweb,TRUE',
    'LocalhostAttack,http://127.0.0.1:8080/careers,TRUE',
    'Wix,https://www.wix.com/jobs,false',
    ',,,',
  ].join('\r\n');

  const extracted = extractSourcesFromSheetRows(parseCsv(csv));
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].name, 'Similarweb, Ltd');
  assert.equal(extracted[0].is_active, true);
  assert.equal(extracted[1].name, 'Wix');
  assert.equal(extracted[1].is_active, false);
});

test('cleanScrapedMarkdown strips tracking pixels while keeping job links, and URL validator blocks private hosts', () => {
  const dirty = [
    '# Jobs',
    '![Image 1](https://analytics.twitter.com/1/i/adsct?foo=bar)',
    '',
    '',
    '',
    '[Big Data Analyst Tel Aviv](https://job-boards.greenhouse.io/similarweb/jobs/6897277)',
  ].join('\n');

  const cleaned = cleanScrapedMarkdown(dirty, 5000);
  assert.equal(cleaned.includes('analytics.twitter.com'), false);
  assert.ok(
    cleaned.includes(
      '[Big Data Analyst Tel Aviv](https://job-boards.greenhouse.io/similarweb/jobs/6897277)',
    ),
  );

  assert.throws(() => normalizeAndValidateUrl('http://localhost:3000/test'));
  assert.throws(() => normalizeAndValidateUrl('http://192.168.1.1/admin'));
});

test('extractNavigationFromMarkdown switches Next/?page=2 URLs beyond 45k chars and flags JS-only # pagination', () => {
  const longPaddedMarkdown = [
    '# Israel Jobs',
    'x '.repeat(26000),
    '[Sr Data Analyst](https://jobs.paloaltonetworks.com/en/job/tel-aviv/sr-data-analyst/47263/101)',
    '[Next](https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2/2)',
  ].join('\n');

  // Truncated markdown keeps both head & tail via cleanScrapedMarkdown
  const truncatedForLlm = cleanScrapedMarkdown(longPaddedMarkdown, 45000);
  assert.ok(truncatedForLlm.includes('sr-data-analyst'));

  const navPage1 = extractNavigationFromMarkdown(
    longPaddedMarkdown,
    'https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2',
  );
  assert.equal(
    navPage1.nextPageUrl,
    'https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2/2',
  );
  assert.equal(navPage1.hasJsOnlyPagination, false);

  const navPage2 = extractNavigationFromMarkdown(
    '[Next](https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2/3)',
    'https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2/2',
  );
  assert.equal(
    navPage2.nextPageUrl,
    'https://jobs.paloaltonetworks.com/en/location/israel-jobs/47263/294640/2/3',
  );

  // JS-only # pagination (like Phoenix Nuxt button pagination) must NOT loop on #
  const jsNav = extractNavigationFromMarkdown(
    '[2](https://www.fnx.co.il/career/open-positions/#)\n[הבא](https://www.fnx.co.il/career/open-positions/#)',
    'https://www.fnx.co.il/career/open-positions/',
  );
  assert.equal(jsNav.nextPageUrl, null);
  assert.equal(jsNav.hasJsOnlyPagination, true);

  // Homepage -> external ATS board discovery
  const atsNav = extractNavigationFromMarkdown(
    'We are hiring! [See open roles](https://job-boards.greenhouse.io/exampleco)',
    'https://exampleco.com/',
  );
  assert.equal(atsNav.subpageCareerUrl, 'https://job-boards.greenhouse.io/exampleco');
});

test('detectBotBlock catches Cloudflare WAF walls while passing real job boards', () => {
  const cfBlock = [
    '# Sorry, you have been blocked',
    'Cloudflare Ray ID: a6091b9c9cdfc93f',
    '[Cloudflare](https://www.cloudflare.com/5xx-error-landing)',
  ].join('\n');
  assert.equal(detectBotBlock(cfBlock), 'Blocked by Cloudflare WAF');

  const normalBoard = `${'[Data Analyst](https://jobs.example.com/1)\n'.repeat(10)}Cloudflare security footer`;
  assert.equal(detectBotBlock(normalBoard), null);
});

test('prioritizeSourcesByPrompt boosts traditional sector sources for "low tech" and avoids high-tech false positives', () => {
  const mkSource = (name: string, url: string): SourceRecord => ({
    id: name,
    name,
    url,
    is_active: true,
    last_scanned_at: null,
    created_at: new Date().toISOString(),
  });

  const input = [
    mkSource('דיאלוג (Dialog)', 'https://www.dialog.co.il/high-tech/jobs'),
    mkSource('Innovid', 'https://jobs.techaviv.com/jobs/innovid'),
    mkSource('הפניקס', 'https://www.fnx.co.il/career/open-positions/'),
    mkSource('בנק לאומי', 'https://www.drushim.co.il/jobs/23181'),
  ];

  const ordered = prioritizeSourcesByPrompt(input, 'low tech');
  assert.ok(
    ['הפניקס', 'בנק לאומי'].includes(ordered[0].name) &&
    ['הפניקס', 'בנק לאומי'].includes(ordered[1].name),
  );
});

test('htmlToMarkdown converts anchors cleanly, strips scripts, and preserves Next pagination links', () => {
  const html = `<!doctype html><html><head><title>Jobs</title><script>var x=1;</script></head><body>
    <h1>הראל ביטוח &amp; פיננסים</h1>
    <div class="job"><a href="/jobs/data-analyst-101">Senior Data Analyst</a></div>
    <nav><a href="?page=2">הבא</a></nav>
  </body></html>`;
  const md = htmlToMarkdown(html, 'https://tech.harel-group.co.il/');
  assert.equal(md.includes('var x=1'), false);
  assert.ok(md.includes('הראל ביטוח & פיננסים'));
  assert.ok(md.includes('[Senior Data Analyst](https://tech.harel-group.co.il/jobs/data-analyst-101)'));
  assert.ok(md.includes('[הבא](https://tech.harel-group.co.il/?page=2)'));
});

async function makeHebrewRtlDocxFixture(): Promise<{
  buffer: Buffer;
  master: TailoredCV;
  summary: string;
  bullet: string;
  toolboxItems: string;
}> {
  const summary =
    'אנליסטית נתונים עם ניסיון של 5 שנים בניתוח נתוני מוצר, בניית דשבורדים ב-Power BI וכתיבת שאילתות SQL מתקדמות.';
  const bullet =
    'בניית מודלים לחיזוי נטישה ב-Python ו-XGBoost ודשבורדים ניהוליים ב-Power BI ו-Tableau שהגדילו המרות ב-18%.';
  const toolboxItems = 'SQL (BigQuery, PostgreSQL), Python (Pandas), Power BI, Tableau, A/B Testing.';

  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    <w:p><w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>עדן חדד</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>גבעתיים | edenhadad70@gmail.com | </w:t></w:r><w:hyperlink r:id="rId1"><w:r><w:t>LinkedIn</w:t></w:r></w:hyperlink></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>${summary}</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>ניסיון תעסוקתי</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>אנליסטית נתונים | יועצת עצמאית | 2023 – היום</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:sz w:val="20"/><w:rtl/></w:rPr><w:t>${bullet}</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>השכלה</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:rtl/></w:rPr><w:t>תואר ראשון בהנדסת תעשייה וניהול | אוניברסיטת בן גוריון</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>כלים טכנולוגיים</w:t></w:r></w:p>
    <w:p><w:pPr><w:bidi/></w:pPr><w:r><w:rPr><w:b/><w:rtl/></w:rPr><w:t>אנליטיקה ו-BI:</w:t></w:r><w:r><w:rPr><w:sz w:val="19"/></w:rPr><w:t> ${toolboxItems}</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('word/document.xml', docXml);
  const buffer = await zip.generateAsync({ type: 'nodebuffer' });

  const info = await extractDocxInfo(buffer);
  const master: TailoredCV = {
    name: 'עדן חדד',
    title: 'אנליסטית נתונים',
    contactLine: 'גבעתיים | edenhadad70@gmail.com | LinkedIn',
    summary,
    experience: [
      {
        role: 'אנליסטית נתונים',
        company: 'יועצת עצמאית',
        period: '2023 – היום',
        bullets: [bullet],
      },
    ],
    education: ['תואר ראשון בהנדסת תעשייה וניהול | אוניברסיטת בן גוריון'],
    toolbox: [{ category: 'אנליטיקה ו-BI', items: toolboxItems }],
    layout: info.layout,
  };

  return { buffer, master, summary, bullet, toolboxItems };
}

test('detectJobLanguage classifies Hebrew tech JDs (with SQL/Python/Power BI) as he and English JDs as en', () => {
  const hebrewTechJd = `
    תיאור התפקיד:
    אנו מחפשים Data Analyst מנוסה להצטרף לצוות ה-BI והאנליטיקה של הארגון בתל אביב.
    במסגרת התפקיד תעבדו מול מנהלי מוצר ושיווק, תבנו דשבורדים מתקדמים ב-Power BI וב-Tableau,
    ותכתבו שאילתות SQL מורכבות מעל BigQuery ו-PostgreSQL.
    דרישות התפקיד:
    - ניסיון של שנתיים ומעלה בעבודה עם SQL ו-Python (Pandas, NumPy)
    - היכרות עם A/B Testing, Funnel Analysis ומודלים סטטיסטיים
    - תואר ראשון בהנדסת תעשייה וניהול או תחום רלוונטי
  `;
  assert.equal(
    detectJobLanguage(hebrewTechJd, 'Data Analyst עבור ארגון בריאות במרכז הארץ'),
    'he',
  );

  const englishJdOnIsraeliSite = `
    [דלג לתוכן](https://example.co.il/he)
    We are looking for a Senior Product Data Analyst to join our Tel Aviv analytics group.
    Responsibilities include owning KPI dashboards in Looker and Tableau, writing complex SQL queries on Snowflake,
    designing A/B tests with product managers, and partnering with engineering teams to improve retention and funnel conversion.
    Requirements: 3+ years of experience as a Data Analyst, strong SQL and Python skills, and excellent communication skills.
  `;
  assert.equal(detectJobLanguage(englishJdOnIsraeliSite, 'Senior Product Data Analyst'), 'en');
});

test('parseGoogleDocId and fetchGoogleDocAsDocx handle valid .docx export, private docs, and invalid archives', async () => {
  const parsed = parseGoogleDocId(
    'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit?usp=sharing',
  );
  assert.equal(parsed.docId, '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(
    parsed.exportDocxUrl,
    'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=docx',
  );

  const bare = parseGoogleDocId('1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');
  assert.equal(bare.docId, '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789');

  const { buffer: sampleDocx } = await makeSampleDocxFixture();
  const fetched = await fetchGoogleDocAsDocx(parsed.canonicalUrl, {
    language: 'he',
    fetchFn: async () =>
      new Response(new Uint8Array(sampleDocx), {
        status: 200,
        headers: {
          'content-type':
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'content-disposition': "attachment; filename*=UTF-8''%D7%A7%D7%95%D7%A8%D7%95%D7%AA_%D7%97%D7%99%D7%99%D7%9D.docx",
        },
      }),
  });
  assert.equal(fetched.buffer[0], 0x50);
  assert.equal(fetched.buffer[1], 0x4b);
  assert.equal(fetched.filename, 'קורות_חיים.docx');
  assert.ok(fetched.contentHash.length === 64);

  await assert.rejects(
    () =>
      fetchGoogleDocAsDocx(parsed.canonicalUrl, {
        fetchFn: async () =>
          new Response('<html>Sign in to Google</html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
      }),
    /Anyone with the link/i,
  );
});

test('Hebrew RTL .docx patching preserves <w:bidi/>, <w:rtl/>, Hebrew text, English tech runs, and 1-page PDF validation', async () => {
  const { buffer, master, summary, toolboxItems } = await makeHebrewRtlDocxFixture();
  assert.equal(master.layout?.isRtl, true);

  const blocks = await extractTailorableBlocksFromDocx(buffer, master);
  assert.equal(blocks.length, 3);

  const fullToolbox = `אנליטיקה ו-BI: ${toolboxItems}`;
  const { replacements } = sanitizeSurgicalReplacements(
    [
      {
        original_text: summary,
        tailored_text:
          'אנליסטית נתונים עם 5 שנות ניסיון בדשבורדים ב-Power BI, שאילתות SQL וניתוח מוצר.',
      },
      {
        original_text: fullToolbox,
        tailored_text: 'Power BI, SQL (BigQuery, PostgreSQL), Tableau, Python (Pandas).',
      },
    ],
    blocks,
  );

  assert.ok(replacements[fullToolbox].startsWith('אנליטיקה ו-BI:'));

  const onePagePdf = await makeTestPdfBuffer(1);
  const built = await buildAndValidateTemplateCv({
    originalDocxBuffer: buffer,
    masterTemplate: master,
    allowedBlocks: blocks,
    replacements,
    language: 'he',
    convertDocxToPdfFn: async () => onePagePdf,
  });

  assert.equal(built.ok, true);
  if (built.ok) {
    assert.equal(built.pageCount, 1);
    assert.equal(built.docxBuffer[0], 0x50);
    assert.equal(built.docxBuffer[1], 0x4b);
    assert.ok(built.pdfBuffer.subarray(0, 5).toString('latin1').startsWith('%PDF-'));

    const zip = await JSZip.loadAsync(built.docxBuffer);
    const patchedXml = await zip.file('word/document.xml')!.async('string');
    assert.ok(patchedXml.includes('<w:bidi/>'));
    assert.ok(patchedXml.includes('<w:rtl/>'));
    assert.ok(patchedXml.includes('<w:hyperlink r:id="rId1">'));

    const text = (await mammoth.extractRawText({ buffer: built.docxBuffer })).value;
    assert.ok(text.includes('אנליסטית נתונים עם 5 שנות ניסיון'));
    assert.ok(text.includes('Power BI'));
  }

  // Rejects Hebrew validation if tailored body was accidentally translated to English-only
  await assert.rejects(
    () =>
      buildAndValidateTemplateCv({
        originalDocxBuffer: buffer,
        masterTemplate: master,
        allowedBlocks: blocks,
        replacements: {
          [summary]: 'English only summary without Hebrew',
          [master.experience[0].bullets[0]]: 'English only bullet without Hebrew',
        },
        language: 'he',
        convertDocxToPdfFn: async () => onePagePdf,
      }),
    (err: unknown) => err instanceof CvValidationError,
  );
});

test('checkJobLiveness detects 404/410, generic careers redirects, Hebrew/English closed text, and falls back to Jina on 403', async () => {
  assert.ok(detectClosedJobReason('Sorry, this position is no longer accepting applications.'));
  assert.ok(detectClosedJobReason('המשרה אינה פעילה יותר באתר'));
  assert.equal(
    isGenericCareersRedirect(
      'https://example.com/careers/jobs/123456',
      'https://example.com/careers',
    ),
    true,
  );
  assert.equal(
    isGenericCareersRedirect(
      'https://www.sqlink.com/career/data-big-data-bi/data-analyst/data-analyst-1/',
      'https://www.sqlink.com/career/data-big-data-bi/data-analyst/data-analyst-1/',
    ),
    false,
  );

  const dead404 = await checkJobLiveness('https://example.com/jobs/999', {
    fetchFn: async () => new Response('Not Found', { status: 404 }),
  });
  assert.equal(dead404.alive, false);

  const cloudflareThenJina = await checkJobLiveness(
    'https://www.sqlink.com/career/data-big-data-bi/data-analyst/data-analyst-1/',
    {
      fetchFn: async (input) => {
        const u = String(input);
        if (u.startsWith('https://r.jina.ai/')) {
          return new Response(
            'Title: Data Analyst\nURL Source: https://www.sqlink.com/career/data-big-data-bi/data-analyst/data-analyst-1/\n\nדרוש/ה Data Analyst עם ניסיון ב-SQL, Power BI ו-Python לצוות אנליטיקה במרכז.',
            { status: 200 },
          );
        }
        return new Response('Just a moment...', { status: 403 });
      },
    },
  );
  assert.equal(cloudflareThenJina.alive, true);
});

test('retailorJobRow and resetOpenJobsBatch update live jobs with latest template and archive closed jobs', async () => {
  const { buffer: heBuffer, master: heMaster, summary: heSummary } =
    await makeHebrewRtlDocxFixture();
  const onePagePdf = await makeTestPdfBuffer(1);

  const storedRows: Array<Record<string, unknown>> = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      source_id: null,
      company: 'SQLink',
      title: 'דאטה אנליסט במרכז',
      url: 'https://www.sqlink.com/career/data/1',
      match_score: 8,
      summary_hebrew: 'תקציר ישן למשרה במרכז הארץ עם דרישות אנליטיקה.',
      changes_made: '- Initial version',
      tailored_cv_json: heMaster,
      tailoring_diffs_json: {},
      language: 'en',
      archive_reason: null,
      status: 'pending_review',
      validation_error: null,
      applied_at: null,
      updated_at: '2026-11-29T00:00:00.000Z',
      created_at: '2026-11-29T00:00:00.000Z',
      job_description: 'תיאור המשרה: דרוש/ה אנליסט נתונים עם SQL ו-Power BI.',
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      source_id: null,
      company: 'OldCo',
      title: 'Expired Analyst',
      url: 'https://example.com/jobs/expired-404',
      match_score: 7,
      summary_hebrew: 'תקציר למשרה שנסגרה כבר באתר החברה.',
      changes_made: '- Initial version',
      tailored_cv_json: heMaster,
      tailoring_diffs_json: {},
      language: 'en',
      archive_reason: null,
      status: 'pending_review',
      validation_error: null,
      applied_at: null,
      updated_at: '2026-11-28T00:00:00.000Z',
      created_at: '2026-11-28T00:00:00.000Z',
      job_description: 'Looking for Data Analyst',
    },
  ];

  // Minimal in-memory Supabase query builder mock for `jobs`
  const mockSupabase = {
    from: () => {
      let filterIds: string[] | null = null;
      let filterEqId: string | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;

      const chain = {
        select: () => chain,
        in: (col: string, vals: string[]) => {
          if (col === 'id') filterIds = vals;
          if (col === 'status') {
            filterIds = storedRows
              .filter((r) => vals.includes(String(r.status)))
              .map((r) => String(r.id));
          }
          return chain;
        },
        order: () => chain,
        eq: (col: string, val: string) => {
          if (col === 'id') {
            filterEqId = val;
            if (pendingUpdate) {
              const target = storedRows.find((r) => r.id === val);
              if (target) Object.assign(target, pendingUpdate);
            }
          }
          return chain;
        },
        update: (payload: Record<string, unknown>) => {
          pendingUpdate = payload;
          return chain;
        },
        single: async () => {
          const row = storedRows.find((r) => r.id === filterEqId) ?? null;
          return { data: row ? { ...row } : null, error: null };
        },
        then: (resolve: (v: { data: unknown; error: null }) => void) => {
          const rows = filterIds
            ? storedRows.filter((r) => filterIds!.includes(String(r.id)))
            : storedRows;
          resolve({ data: rows.map((r) => ({ ...r })), error: null });
        },
      };
      return chain;
    },
  };

  const updatedLive = await retailorJobRow(
    storedRows[0] as unknown as JobRecord & { job_description: string },
    {
      supabase: mockSupabase as unknown as NonNullable<
        Parameters<typeof retailorJobRow>[1]
      >['supabase'],
      deps: {
        scrapeFn: async () =>
          'אנו מגייסים Data Analyst לצוות הנתונים בתל אביב. נדרש ניסיון ב-SQL, Power BI, Python וניתוח נתוני מוצר.',
        getMasterTemplateFn: async (lang) => {
          assert.equal(lang, 'he');
          return { language: 'he', template: heMaster, docxBuffer: heBuffer };
        },
        analyzeFn: async () => ({
          company: 'SQLink',
          title: 'דאטה אנליסט במרכז',
          match_score: 9,
          summary_hebrew: 'משרת דאטה אנליסט בתל אביב עם עבודה על SQL, Power BI ו-Python.',
          changes_made: '- Tailored Hebrew summary for SQL and Power BI.',
          replacements: {
            [heSummary]:
              'אנליסטית נתונים עם 5 שנות ניסיון בדשבורדים ב-Power BI, שאילתות SQL וניתוח מוצר.',
          },
          tailored_cv_json: heMaster,
        }),
        buildCvFn: async (p) =>
          buildAndValidateTemplateCv({
            ...p,
            convertDocxToPdfFn: async () => onePagePdf,
          }),
      },
    },
  );

  assert.equal(updatedLive.language, 'he');
  assert.equal(updatedLive.match_score, 9);
  assert.notEqual(updatedLive.updated_at, '2026-11-29T00:00:00.000Z');

  // Now run resetOpenJobsBatch across both jobs (1 live HE, 1 closed 404)
  const resetResult = await resetOpenJobsBatch({
    batchSize: 5,
    deps: {
      supabase: mockSupabase as unknown as NonNullable<
        Parameters<typeof retailorJobRow>[1]
      >['supabase'],
      checkLivenessFn: async (u) => {
        if (u.includes('expired-404')) {
          return { alive: false, reason: 'Job closed/expired', detail: 'HTTP 404' };
        }
        return {
          alive: true,
          finalUrl: u,
          markdown:
            'אנו מגייסים Data Analyst לצוות הנתונים בתל אביב. נדרש ניסיון ב-SQL, Power BI ו-Python.',
        };
      },
      getMasterTemplateFn: async (lang) => ({
        language: lang,
        template: heMaster,
        docxBuffer: heBuffer,
      }),
      analyzeFn: async () => ({
        company: 'SQLink',
        title: 'דאטה אנליסט במרכז',
        match_score: 9,
        summary_hebrew: 'משרת דאטה אנליסט מעודכנת בתל אביב עם SQL ו-Power BI.',
        changes_made: '- Rebuilt with latest Hebrew template',
        replacements: {
          [heSummary]:
            'אנליסטית נתונים עם 5 שנות ניסיון בדשבורדים ב-Power BI, שאילתות SQL וניתוח מוצר.',
        },
        tailored_cv_json: heMaster,
      }),
      buildCvFn: async (p) =>
        buildAndValidateTemplateCv({
          ...p,
          convertDocxToPdfFn: async () => onePagePdf,
        }),
    },
  });

  assert.equal(resetResult.archived.length, 1);
  assert.equal(resetResult.archived[0].id, '22222222-2222-4222-8222-222222222222');
  assert.equal(storedRows[1].status, 'archived');
  assert.equal(storedRows[1].archive_reason, 'Job closed/expired');
  assert.equal(resetResult.rebuilt.length, 1);
  assert.equal(resetResult.rebuilt[0].language, 'he');
});

test('validateLetterContent rejects AI clichés and builds valid EN & HE RTL 1-page letter PDFs', async () => {
  const slopCheck = validateLetterContent({
    coverLetter:
      'I am writing to express my keen interest in joining your dynamic environment and leveraging my extensive background.',
    personalNote: 'Thrilled to apply for this synergy opportunity!',
    language: 'en',
  });
  assert.equal(slopCheck.valid, false);
  assert.ok(slopCheck.slopMatches.length >= 3);

  const hebrewSlop = validateLetterContent({
    coverLetter:
      'שלום רב, בהתרגשות רבה אני פונה אליכם כדי להשתלב בסביבה דינמית ולתרום מניסיוני.',
    personalNote: 'היי, אשמח להצטרף לצוות ולתרום מניסיוני הרב באנליטיקה.',
    language: 'he',
  });
  assert.equal(hebrewSlop.valid, false);
  assert.ok(hebrewSlop.slopMatches.includes('בהתרגשות רבה'));

  const cleanEnCover = [
    'Hi Similarweb team,',
    '',
    'I have spent over five years working as a Data Analyst across e-commerce at Shufersal, a product analytics startup at Montara, and independent consulting, building SQL pipelines, Python models, and Power BI/Tableau dashboards.',
    '',
    'After working across enterprise, startup, and freelance environments, I recently got married and am intentionally looking for a stable, well-structured, long-term role where I can invest myself, contribute to the team, and grow professionally.',
    '',
    'Best,',
    'Eden Hadad',
  ].join('\n');
  const cleanEnNote =
    'I bring 5+ years of SQL, Python, and BI analytics experience from Shufersal and Montara. Having recently gotten married, I am looking for a solid, long-term team where I can settle in and make a steady impact.';

  assert.equal(
    validateLetterContent({
      coverLetter: cleanEnCover,
      personalNote: cleanEnNote,
      language: 'en',
    }).valid,
    true,
  );

  const cleanHeCover = [
    'שלום רב,',
    '',
    'במהלך חמש השנים האחרונות עבדתי כ-Data Analyst בשופרסל, בסטארטאפ Montara ובפרויקטים עצמאיים, עם ניסיון מעשי ב-SQL, Python, Power BI ו-BigQuery.',
    '',
    'לאחר שצברתי ניסיון בחברה גדולה, בסטארטאפ וכעצמאי, התחתנתי לאחרונה ואני מחפש כעת תפקיד יציב, מסודר ולטווח ארוך שבו אוכל להשקיע, לתרום לצוות ולהתפתח מקצועית.',
    '',
    'בברכה,',
    'עדן חדד',
  ].join('\n');
  const cleanHeNote =
    'שלום, אני מביא איתי מעל 5 שנות ניסיון ב-SQL, Python ו-BI משופרסל ומ-Montara. התחתנתי לאחרונה ואני מחפש כעת צוות יציב ומסודר להשתלב בו לטווח ארוך.';

  assert.equal(
    validateLetterContent({
      coverLetter: cleanHeCover,
      personalNote: cleanHeNote,
      language: 'he',
    }).valid,
    true,
  );

  const heDocx = await buildLetterDocxBuffer({
    docType: 'cover_letter',
    language: 'he',
    bodyText: cleanHeCover,
    candidateName: 'עדן חדד',
    company: 'בנק לאומי',
    title: 'דאטה אנליסט',
  });
  assert.equal(heDocx[0], 0x50);
  assert.equal(heDocx[1], 0x4b);

  const heZip = await JSZip.loadAsync(heDocx);
  const heXml = await heZip.file('word/document.xml')!.async('string');
  assert.ok(heXml.includes('<w:bidi/>'));
  assert.ok(heXml.includes('<w:rtl/>'));
  const heExtracted = (await mammoth.extractRawText({ buffer: heDocx })).value;
  assert.ok(heExtracted.includes('התחתנתי לאחרונה'));
  assert.ok(heExtracted.includes('Power BI'));

  const onePagePdf = await makeTestPdfBuffer(1);
  const pdfResult = await generateLetterPdfBuffer({
    docType: 'personal_note',
    language: 'en',
    bodyText: cleanEnNote,
    candidateName: 'Eden Hadad',
    company: 'Similarweb',
    title: 'Senior Data Analyst',
    convertDocxToPdfFn: async () => onePagePdf,
  });
  assert.ok(pdfResult.subarray(0, 5).toString('latin1').startsWith('%PDF-'));
});

test('analyzeRawJobText persists Hebrew and English pasted jobs with url=null and retailorJobRow handles pasted jobs', async () => {
  const { buffer: enBuffer, master: enMaster, summary: enSummary } =
    await makeSampleDocxFixture();
  const { buffer: heBuffer, master: heMaster, summary: heSummary } =
    await makeHebrewRtlDocxFixture();
  const onePagePdf = await makeTestPdfBuffer(1);

  const insertedRows: Array<Record<string, unknown>> = [];
  const mockSupabase = {
    from: () => {
      let inserted: Record<string, unknown> | null = null;
      let targetId: string | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;

      const chain = {
        insert: (payload: Record<string, unknown>) => {
          inserted = {
            id: `00000000-0000-4000-8000-00000000000${insertedRows.length + 1}`,
            created_at: new Date().toISOString(),
            applied_at: null,
            archive_reason: null,
            cover_letter_text: null,
            personal_note_text: null,
            cover_letter_updated_at: null,
            ...payload,
          };
          insertedRows.push(inserted);
          return chain;
        },
        update: (payload: Record<string, unknown>) => {
          pendingUpdate = payload;
          return chain;
        },
        eq: (_col: string, val: string) => {
          targetId = val;
          if (pendingUpdate) {
            const found = insertedRows.find((r) => r.id === val);
            if (found) Object.assign(found, pendingUpdate);
          }
          return chain;
        },
        select: () => chain,
        single: async () => {
          const row =
            inserted ?? insertedRows.find((r) => r.id === targetId) ?? null;
          return { data: row ? { ...row } : null, error: null };
        },
      };
      return chain;
    },
  };

  type SupaArg = NonNullable<Parameters<typeof analyzeRawJobText>[0]['deps']>['supabase'];

  // 1. Pasted Hebrew tech JD
  const heRes = await analyzeRawJobText({
    rawText:
      'דרוש/ה Data Analyst לצוות הנתונים של החברה בתל אביב. ניסיון מוכח ב-SQL, Python, Power BI וניתוח משפכים עסקיים.',
    deps: {
      supabase: mockSupabase as unknown as SupaArg,
      getMasterTemplateFn: async (lang) => {
        assert.equal(lang, 'he');
        return { template: heMaster, docxBuffer: heBuffer };
      },
      analyzeFn: async () => ({
        company: 'TechIL',
        title: 'Data Analyst',
        match_score: 9,
        summary_hebrew: 'משרת אנליסט נתונים בתל אביב עם SQL, Python ו-Power BI.',
        changes_made: '- Adjusted Hebrew summary for TechIL',
        replacements: {
          [heSummary]:
            'אנליסטית נתונים עם 5 שנות ניסיון בדשבורדים ב-Power BI, שאילתות SQL וניתוח מוצר.',
        },
        tailored_cv_json: heMaster,
      }),
      buildCvFn: async (p) =>
        buildAndValidateTemplateCv({
          ...p,
          convertDocxToPdfFn: async () => onePagePdf,
        }),
    },
  });

  assert.equal(heRes.alreadyExisted, false);
  assert.equal(heRes.job.input_type, 'text');
  assert.equal(heRes.job.url, null);
  assert.equal(heRes.job.language, 'he');
  assert.equal(heRes.job.status, 'pending_review');

  // 2. Pasted English JD
  const enRes = await analyzeRawJobText({
    rawText:
      'We are hiring a Senior Product Data Analyst in Tel Aviv. Strong SQL, Python, Amplitude, and A/B testing experience required.',
    companyHint: 'Acme Analytics',
    titleHint: 'Senior Product Data Analyst',
    deps: {
      supabase: mockSupabase as unknown as SupaArg,
      getMasterTemplateFn: async (lang) => {
        assert.equal(lang, 'en');
        return { template: enMaster, docxBuffer: enBuffer };
      },
      analyzeFn: async () => ({
        company: 'Acme Analytics',
        title: 'Senior Product Data Analyst',
        match_score: 9,
        summary_hebrew: 'משרת Product Data Analyst בתל אביב עם SQL, Python ו-A/B testing.',
        changes_made: '- Emphasized product funnels in English summary',
        replacements: {
          [enSummary]:
            'Data Analyst with a B.Sc. in Industrial Engineering and 5+ years driving product funnels and revenue.',
        },
        tailored_cv_json: enMaster,
      }),
      buildCvFn: async (p) =>
        buildAndValidateTemplateCv({
          ...p,
          convertDocxToPdfFn: async () => onePagePdf,
        }),
    },
  });

  assert.equal(enRes.job.input_type, 'text');
  assert.equal(enRes.job.url, null);
  assert.equal(enRes.job.language, 'en');

  // 3. Re-tailoring a pasted-text job (url === null) uses saved job_description cleanly
  const storedHe = insertedRows[0] as unknown as JobRecord & { job_description: string };
  const retailoredHe = await retailorJobRow(storedHe, {
    supabase: mockSupabase as unknown as NonNullable<
      Parameters<typeof retailorJobRow>[1]
    >['supabase'],
    deps: {
      getMasterTemplateFn: async (lang) => ({
        language: lang,
        template: heMaster,
        docxBuffer: heBuffer,
      }),
      analyzeFn: async () => ({
        company: 'TechIL',
        title: 'Data Analyst',
        match_score: 10,
        summary_hebrew: 'משרת אנליסט נתונים מעודכנת בתל אביב עם SQL ו-Power BI.',
        changes_made: '- Re-tailored pasted job using saved job_description',
        replacements: {
          [heSummary]:
            'אנליסטית נתונים עם 5 שנות ניסיון בדשבורדים ב-Power BI, שאילתות SQL וניתוח מוצר.',
        },
        tailored_cv_json: heMaster,
      }),
      buildCvFn: async (p) =>
        buildAndValidateTemplateCv({
          ...p,
          convertDocxToPdfFn: async () => onePagePdf,
        }),
    },
  });

  assert.equal(retailoredHe.match_score, 10);
  assert.equal(retailoredHe.language, 'he');
});

test('formatGeminiError extracts retryDelay and turns raw 429 JSON into a clean user-friendly message', () => {
  const raw429 = new Error(
    '{"error":{"code":429,"message":"You exceeded your current quota... Please retry in 58.604247978s.","status":"RESOURCE_EXHAUSTED","details":[{"retryDelay":"58s"}]}}',
  );
  assert.equal(extractGeminiRetryDelaySeconds(raw429), 59);
  const formatted = formatGeminiError(raw429);
  assert.equal(
    formatted.message,
    'Gemini rate limit reached (Free Tier requests/min). Please wait ~59s and try again.',
  );
});
