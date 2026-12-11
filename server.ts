import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
]);

function inferMimeTypeFromFileName(fileName: string): string | null {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  return null;
}

function cleanExtractedId(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();
  if (
    lower === 'null' ||
    lower === 'none' ||
    lower === 'n/a' ||
    lower === 'na' ||
    lower === 'unknown' ||
    trimmed === '-'
  ) {
    return undefined;
  }
  return trimmed;
}

function normalizeExtractedDate(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;

  // Already YYYY-MM-DD or ISO timestamp starting with YYYY-MM-DD
  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${y}-${mm}-${dd}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY common on Ethiopian bank receipts
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (dmyMatch) {
    const [, first, second, y] = dmyMatch;
    const n1 = Number(first);
    const n2 = Number(second);
    const day = n1 > 12 ? n1 : n2 > 12 ? n2 : n1;
    const month = n1 > 12 ? n2 : n2 > 12 ? n1 : n2;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, '0');
    const d = String(parsed.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return undefined;
}

function normalizeExtractedAmount(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.round(val * 100) / 100;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    if (cleaned) {
      const n = Number(cleaned[1]);
      if (Number.isFinite(n) && n > 0) {
        return Math.round(n * 100) / 100;
      }
    }
  }
  return undefined;
}

function normalizeNonNegativeAmount(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
    return Math.round(val * 100) / 100;
  }
  if (typeof val === 'string') {
    const cleaned = val.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
    if (cleaned) {
      const n = Number(cleaned[1]);
      if (Number.isFinite(n) && n >= 0) {
        return Math.round(n * 100) / 100;
      }
    }
  }
  return undefined;
}

function extractTextFromPdfBuffer(buffer: Buffer): string {
  const chunks: string[] = [];
  try {
    const rawLatin = buffer.toString('latin1');
    chunks.push(rawLatin.replace(/[^\x20-\x7E\r\n]+/g, ' '));

    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let match: RegExpExecArray | null;
    while ((match = streamRegex.exec(rawLatin)) !== null) {
      const streamBytes = Buffer.from(match[1], 'latin1');
      let inflated: Buffer | null = null;
      try {
        inflated = zlib.inflateSync(streamBytes);
      } catch {
        try {
          inflated = zlib.inflateRawSync(streamBytes);
        } catch {
          inflated = null;
        }
      }
      if (inflated) {
        const str = inflated.toString('latin1');
        // Extract text inside PDF string literals (...) as well as readable runs
        const literalMatches = str.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
        if (literalMatches && literalMatches.length > 0) {
          chunks.push(
            literalMatches
              .map((m) =>
                m
                  .slice(1, -1)
                  .replace(/\\([()\\])/g, '$1')
                  .replace(/[^\x20-\x7E]/g, ' ')
              )
              .join(' ')
          );
        }
        chunks.push(str.replace(/[^\x20-\x7E\r\n]+/g, ' '));
      }
      if (chunks.join('\n').length > 32000) break;
    }
  } catch {
    // Ignore PDF stream decode issues
  }
  return chunks.join('\n').replace(/[ \t]+/g, ' ').trim();
}

interface ParsedReceiptFallback {
  transactionId?: string;
  referenceNumber?: string;
  amount?: number;
  transferredAmount?: number;
  bankCommission?: number;
  payerName?: string;
  payeeName?: string;
  payeeAccountNumber?: string;
  paymentDate?: string;
  bankChannel?: 'CBE' | 'Coop';
}

function parseReceiptFallbackFromText(
  text: string,
  qrHint?: string
): ParsedReceiptFallback {
  const combined = [qrHint || '', text || ''].filter(Boolean).join('\n');
  const out: ParsedReceiptFallback = {};
  if (!combined.trim()) return out;

  if (
    /commercial\s+bank\s+of\s+ethiopia|cbe\s+birr|apps\.cbe\.com\.et/i.test(combined)
  ) {
    out.bankChannel = 'CBE';
  } else if (/cooperative\s+bank\s+of\s+oromia|coopay/i.test(combined)) {
    out.bankChannel = 'Coop';
  }

  // 1. Check QR URL params first if present
  if (qrHint && /^https?:\/\//i.test(qrHint.trim())) {
    try {
      const url = new URL(qrHint.trim());
      for (const k of ['id', 'trx', 'txid', 'tx', 'ref', 'reference', 'ft', 'receipt']) {
        const val = url.searchParams.get(k);
        if (val && val.trim().length >= 5) {
          const ft = val.match(/\b(FT[A-Z0-9]{6,22})/i);
          out.transactionId = ft ? ft[1].toUpperCase() : val.trim();
          out.referenceNumber = out.transactionId;
          break;
        }
      }
      const amtParam =
        url.searchParams.get('amount') ||
        url.searchParams.get('amt') ||
        url.searchParams.get('total');
      if (amtParam) out.amount = normalizeExtractedAmount(amtParam);
      const dateParam = url.searchParams.get('date') || url.searchParams.get('paymentDate');
      if (dateParam) out.paymentDate = normalizeExtractedDate(dateParam);
    } catch {
      // ignore invalid URL
    }
  }

  // 2. FT / Reference patterns
  if (!out.transactionId) {
    const ftMatch = combined.match(/\b(FT[A-Z0-9]{6,22})\b/i);
    if (ftMatch) {
      out.transactionId = ftMatch[1].toUpperCase();
      out.referenceNumber = out.transactionId;
    } else {
      const refMatch = combined.match(
        /(?:Transaction\s*ID|Trx\s*ID|Reference\s*No\.?|Ref\s*No\.?|Receipt\s*No\.?|Payment\s*Ref(?:erence)?)\s*[:=#-]?\s*([A-Z0-9-]{6,26})/i
      );
      if (refMatch) {
        out.transactionId = refMatch[1].trim();
        out.referenceNumber = out.transactionId;
      }
    }
  }

  // 3. Principal, Commission/VAT & Total Amount
  const transferredMatch = combined.match(
    /(?:Transferred\s*Amount|Principal\s*Amount|Net\s*Amount)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  if (transferredMatch) {
    out.transferredAmount = normalizeExtractedAmount(transferredMatch[1]);
  }

  const commMatch = combined.match(
    /(?:Commission(?:\s*\+\s*VAT)?|Service\s*Charge|Bank\s*Charge|Transfer\s*Fee)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  const vatMatch = combined.match(
    /(?:15%\s*VAT|VAT\s*(?:\(\d+%\))?|VAT\s*on\s*Commission)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  const commVal = commMatch ? normalizeNonNegativeAmount(commMatch[1]) ?? 0 : 0;
  const vatVal = vatMatch ? normalizeNonNegativeAmount(vatMatch[1]) ?? 0 : 0;
  if (commMatch || vatMatch) {
    out.bankCommission = Math.round((commVal + vatVal) * 100) / 100;
  }

  const totalMatch = combined.match(
    /(?:Total\s*(?:Amount\s*Debited(?:\s*from\s*customer(?:'?s)?\s*account)?|Debited(?:\s*from\s*customer(?:'?s)?\s*account)?|Paid|Amount)|Debited\s*Amount)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  if (totalMatch) {
    out.amount = normalizeExtractedAmount(totalMatch[1]);
  } else if (!out.amount) {
    const amtMatch = combined.match(
      /(?:Transferred\s*Amount|Amount|ETB|Birr)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
    );
    if (amtMatch) {
      out.amount = normalizeExtractedAmount(amtMatch[1]);
    }
  }

  if (
    out.transferredAmount &&
    out.bankCommission !== undefined &&
    out.bankCommission > 0 &&
    (!out.amount || out.amount <= out.transferredAmount)
  ) {
    out.amount = Math.round((out.transferredAmount + out.bankCommission) * 100) / 100;
  }

  // 4. Date
  if (!out.paymentDate) {
    const dateMatch = combined.match(
      /(?:Payment\s*Date|Transaction\s*Date|Date\s*&\s*Time|Date)\s*[:#-]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}[-\s][A-Za-z]{3,9}[-\s,]\s*\d{4})/i
    );
    if (dateMatch) {
      out.paymentDate = normalizeExtractedDate(dateMatch[1]);
    }
  }

  // 5. Payer / Payee / Account
  const payerMatch = combined.match(
    /(?:Payer|Sender|From\s*Account\s*Name|Debited\s*Customer|Paid\s*By)\s*[:#-][ \t]*([A-Za-z][A-Za-z \t.'-]{2,60})/i
  );
  if (payerMatch) out.payerName = payerMatch[1].trim();

  const payeeMatch = combined.match(
    /(?:Payee|Receiver|Beneficiary|Credited\s*Customer|To\s*Account\s*Name|Paid\s*To)\s*[:#-][ \t]*([A-Za-z][A-Za-z \t.'-]{2,60})/i
  );
  if (payeeMatch) out.payeeName = payeeMatch[1].trim();

  const acctMatch = combined.match(
    /(?:Receiver\s*Account|Beneficiary\s*Account|Account\s*No\.?|Acc(?:ount)?)\s*[:#-]\s*(10\d{10,14}|\*{2,}[0-9]{4})/i
  );
  if (acctMatch) out.payeeAccountNumber = acctMatch[1].trim();

  return out;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('RESOURCE_EXHAUSTED')
  );
}

const MAX_BASE64_LENGTH = 14 * 1024 * 1024; // ~10.5 MB binary file

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '16mb' }));

  app.post('/api/extract-receipt', async (req, res) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const rawFileName = typeof body.fileName === 'string' ? body.fileName : '';
      const rawBase64 = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
      const rawQrHint = typeof body.qrHint === 'string' ? body.qrHint.trim() : '';

      const candidateMime = ALLOWED_MIME_TYPES.has(rawMime)
        ? rawMime
        : inferMimeTypeFromFileName(rawFileName) || '';

      if (!ALLOWED_MIME_TYPES.has(candidateMime)) {
        res.status(400).json({
          error: 'Unsupported receipt file type. Please upload PNG, JPG, WEBP, GIF, or PDF.',
        });
        return;
      }

      const normalizedMime = candidateMime === 'image/jpg' ? 'image/jpeg' : candidateMime;
      const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');

      if (!cleanBase64 || cleanBase64.length > MAX_BASE64_LENGTH) {
        res.status(400).json({
          error: 'Receipt file is empty or exceeds the maximum supported size.',
        });
        return;
      }

      if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
        res.status(400).json({ error: 'Invalid base64 receipt payload.' });
        return;
      }

      const pdfExtractedText =
        normalizedMime === 'application/pdf'
          ? extractTextFromPdfBuffer(Buffer.from(cleanBase64, 'base64'))
          : '';
      const fallback = parseReceiptFallbackFromText(pdfExtractedText, rawQrHint);

      const ai = getGeminiClient();
      if (!ai) {
        if (fallback.transactionId || fallback.amount) {
          res.json(fallback);
          return;
        }
        res.status(503).json({
          error:
            'Automatic receipt extraction service is unavailable because GEMINI_API_KEY is not configured.',
        });
        return;
      }

      const prompt = [
        'You are an accurate Ethiopian bank & mobile money receipt OCR parser (CBE, Coop Bank of Oromia / Coopay, CBE Birr, Telebirr, Bank of Abyssinia, Dashen, Awash, Nib, Zemen).',
        'Carefully read the attached payment receipt image or PDF (including any QR code URL, English text, or Amharic text such as ትራንዛክሽን ID, ሪፈረንስ, የግብይት መለያ, ደረሰኝ ቁጥር, ከፋይ, ተከፋይ, ኮሚሽን) and extract:',
        '1. transactionId: the primary Transaction ID / FT number / Trx ID / Receipt No / Confirmation Code (for example FT25344K9L1M, B94K20112, COOP..., etc.). If a QR URL contains ?id=FT..., extract the FT transaction code cleanly. Empty string only if unreadable.',
        '2. referenceNumber: the Reference Number / Ref No / RRN / Payment Reference / VAT Invoice No printed on the receipt (if separate from transactionId, or same as transactionId if only one code exists). Empty string only if unreadable.',
        '3. amount: total numeric amount debited / shown on the receipt in ETB / Birr INCLUDING bank commission/service charge/VAT (number only, no currency or commas; e.g. 255.75 or 250). Use 0 if unreadable.',
        '4. transferredAmount: numeric principal amount transferred to the beneficiary EXCLUDING bank commission / service charge / VAT (if separately shown on the receipt; else 0).',
        '5. bankCommission: numeric sum of bank service charge / commission + VAT charged on top of the transfer (e.g. if Commission = 5.00 and VAT = 0.75, return 5.75). Use 0 if none or not shown.',
        '6. payerName: the payer / sender / source account holder name printed on the receipt (never the bank name). Empty string if unreadable.',
        '7. payeeName: the payee / receiver / beneficiary / destination account holder name printed on the receipt (e.g. Aleta Wondo Youth Mutual Aid Edir, አለታ ወንዶ..., or destination person/organization). Empty string if unreadable.',
        '8. payeeAccountNumber: destination / receiver bank account number if visible (digits only or masked digits). Empty string if unreadable.',
        '9. paymentDate: ISO date YYYY-MM-DD normalized from whatever date format is printed on the receipt, else empty string.',
        '10. bankChannel: "CBE" if Commercial Bank of Ethiopia / CBE Birr, "Coop" if Cooperative Bank of Oromia / Coopay, else empty string.',
        rawQrHint ? `Hint decoded from QR code on the receipt: ${rawQrHint}` : '',
        pdfExtractedText
          ? `Text extracted from PDF stream:\n${pdfExtractedText.slice(0, 3500)}`
          : '',
        'Return strictly valid JSON object (not an array) matching the schema.',
      ]
        .filter(Boolean)
        .join('\n');

      const extractionSchema = {
        type: Type.OBJECT,
        properties: {
          transactionId: {
            type: Type.STRING,
            description: 'Transaction ID, FT number, or Trx No printed on the receipt.',
          },
          referenceNumber: {
            type: Type.STRING,
            description: 'Reference Number, Ref No, RRN, or Receipt No printed on the receipt.',
          },
          amount: {
            type: Type.NUMBER,
            description: 'Total numeric ETB amount shown/debited on the receipt (including bank commission/VAT if shown), or 0 if not readable.',
          },
          transferredAmount: {
            type: Type.NUMBER,
            description: 'Principal ETB amount transferred to the beneficiary excluding bank commission/service fee/VAT, or 0 if not itemized.',
          },
          bankCommission: {
            type: Type.NUMBER,
            description: 'Sum of bank commission / service fee + VAT in ETB added on top of the transfer, or 0 if none.',
          },
          payerName: {
            type: Type.STRING,
            description: 'Payer or sender name printed on the receipt.',
          },
          payeeName: {
            type: Type.STRING,
            description: 'Payee, receiver, or beneficiary name printed on the receipt.',
          },
          payeeAccountNumber: {
            type: Type.STRING,
            description: 'Destination receiver account number printed on the receipt.',
          },
          paymentDate: {
            type: Type.STRING,
            description: 'Payment date formatted as YYYY-MM-DD if visible, else empty string.',
          },
          bankChannel: {
            type: Type.STRING,
            description: 'Detected bank channel: CBE, Coop, or empty string.',
          },
        },
      };

      const attempts: { model: string; thinkingLevel: ThinkingLevel }[] = [
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
        { model: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL },
      ];

      let responseText: string | undefined;
      let lastError: unknown;
      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i];
        try {
          const response = await ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: normalizedMime,
                    data: cleanBase64,
                  },
                },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: extractionSchema,
            },
          });
          responseText = response.text;
          break;
        } catch (err) {
          lastError = err;
          if (!isTransientGeminiError(err) || i === attempts.length - 1) {
            if (fallback.transactionId || fallback.amount) {
              res.json(fallback);
              return;
            }
            throw err;
          }
          await new Promise((r) => setTimeout(r, 300 * (i + 1)));
        }
      }

      const rawText = (responseText ?? '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
      let parsed: Record<string, unknown> = {};
      try {
        const rawJson = JSON.parse(rawText) as unknown;
        if (Array.isArray(rawJson)) {
          parsed =
            rawJson[0] && typeof rawJson[0] === 'object'
              ? (rawJson[0] as Record<string, unknown>)
              : {};
        } else if (rawJson && typeof rawJson === 'object') {
          parsed = rawJson as Record<string, unknown>;
        }
      } catch {
        if (fallback.transactionId || fallback.amount) {
          res.json(fallback);
          return;
        }
        if (lastError) throw lastError;
        res.status(502).json({
          error: 'Could not parse structured receipt details from the extraction service.',
        });
        return;
      }

      const rawTransferred =
        normalizeExtractedAmount(parsed.transferredAmount) ?? fallback.transferredAmount;
      let bankCommission =
        normalizeNonNegativeAmount(parsed.bankCommission) ?? fallback.bankCommission;
      let amount = normalizeExtractedAmount(parsed.amount) ?? fallback.amount;

      if (
        rawTransferred &&
        bankCommission &&
        bankCommission > 0 &&
        (!amount || Math.abs(amount - rawTransferred) < 0.01)
      ) {
        // Ensure total receipt amount reflects principal + commission when OCR only echoed principal into amount
        if (fallback.amount && fallback.amount > rawTransferred) {
          amount = fallback.amount;
        }
      }
      if (
        amount &&
        rawTransferred &&
        amount > rawTransferred &&
        (bankCommission === undefined || bankCommission === 0)
      ) {
        bankCommission = Math.round((amount - rawTransferred) * 100) / 100;
      }
      const transferredAmount =
        rawTransferred ||
        (amount && bankCommission && bankCommission > 0 && amount > bankCommission
          ? Math.round((amount - bankCommission) * 100) / 100
          : undefined);

      const rawTxId = cleanExtractedId(parsed.transactionId);
      const rawRefNo = cleanExtractedId(parsed.referenceNumber);
      const transactionId = rawTxId || rawRefNo || fallback.transactionId;
      const referenceNumber = rawRefNo || rawTxId || fallback.referenceNumber;
      const payerName = cleanExtractedId(parsed.payerName) || fallback.payerName;
      const payeeName = cleanExtractedId(parsed.payeeName) || fallback.payeeName;
      const payeeAccountNumber =
        cleanExtractedId(parsed.payeeAccountNumber) || fallback.payeeAccountNumber;
      const paymentDate =
        normalizeExtractedDate(parsed.paymentDate) || fallback.paymentDate;
      const bankChannel =
        parsed.bankChannel === 'CBE' || parsed.bankChannel === 'Coop'
          ? parsed.bankChannel
          : fallback.bankChannel;

      res.json({
        amount,
        transferredAmount,
        bankCommission,
        transactionId,
        referenceNumber,
        payerName,
        payeeName,
        payeeAccountNumber,
        paymentDate,
        bankChannel,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Receipt extraction request failed.';
      res.status(502).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      plugins: hmrDisabled
        ? [
            {
              name: 'disable-vite-client-ws',
              enforce: 'post',
              transform(code, id) {
                const cleanId = id.split('?')[0].replace(/\\/g, '/');
                if (!cleanId.endsWith('/vite/dist/client/client.mjs')) {
                  return undefined;
                }
                return code
                  .replace(
                    'async connect(handlers) {',
                    'async connect() { return; }, async _disabledConnect(handlers) {',
                  )
                  .replace('await wsTransport.disconnect();', 'return;')
                  .replace('wsTransport.send(data);', 'return;');
              },
            },
          ]
        : [],
      server: hmrDisabled
        ? { middlewareMode: true, hmr: false, ws: false }
        : { middlewareMode: true, ws: { server: httpServer } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
