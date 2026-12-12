import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { GoogleGenAI, PartMediaResolutionLevel, ThinkingLevel, Type, createPartFromBase64 } from '@google/genai';
import net from 'net';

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
  const lower = fileName.trim().toLowerCase().split('?')[0];
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  return null;
}

function inferMimeTypeFromBuffer(buf: Buffer): string | null {
  if (buf.length < 4) return null;
  if (buf.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('ascii') === 'GIF8') return 'image/gif';
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function isDisallowedHostnameOrIp(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !h ||
    h === 'localhost' ||
    h.endsWith('.localhost') ||
    h.endsWith('.local') ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h === '::'
  ) {
    return true;
  }
  const ipType = net.isIP(h);
  if (ipType === 4) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
  } else if (ipType === 6) {
    if (h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80')) return true;
  }
  return false;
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

function cleanTransactionCandidate(
  val: unknown,
  payeeAccountNumber?: string
): string | undefined {
  const raw = cleanExtractedId(val);
  if (!raw) return undefined;
  const compact = raw.replace(/\s+/g, '');
  if (compact.length < 4) return undefined;
  // Reject bank account numbers, masked accounts, or Ethiopian phone numbers mistakenly placed in FT
  if (/^10\d{10,14}$/.test(compact) || /\*{2,}/.test(compact)) return undefined;
  if (/^(?:\+?251|0)?9\d{8}$/.test(compact)) return undefined;
  if (payeeAccountNumber) {
    const acctDigits = payeeAccountNumber.replace(/\D+/g, '');
    const idDigits = compact.replace(/\D+/g, '');
    if (acctDigits.length >= 8 && idDigits === acctDigits) return undefined;
  }
  const ftInString = compact.match(/(FT[A-Z0-9]{6,22})/i);
  if (ftInString && !/^https?:/i.test(raw)) {
    return ftInString[1].toUpperCase();
  }
  return raw;
}

function normalizeExtractedDate(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;

  // Already YYYY-MM-DD or ISO timestamp starting with YYYY-MM-DD
  const isoMatch = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${y}-${mm}-${dd}`;
    }
  }

  // DD/MM/YYYY, DD-MM-YYYY, or DD.MM.YYYY (with optional trailing time) common on Ethiopian bank receipts
  const dmyMatch = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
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
  const decodedChunks: string[] = [];
  const rawReadableChunks: string[] = [];
  try {
    const rawLatin = buffer.toString('latin1');

    // Prioritize inflated PDF stream text literals & TJ arrays before any raw PDF bytes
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
        // Handle PDF TJ arrays such as [(FT25344) -10 (K9L1M)] TJ cleanly without breaking IDs
        const tjArrays = str.match(/\[(?:[^[\]]|\([^()\\]*(?:\\.[^()\\]*)*\))*\]\s*TJ/g);
        if (tjArrays && tjArrays.length > 0) {
          for (const tj of tjArrays) {
            const parts = tj.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
            if (parts && parts.length > 0) {
              const joined = parts
                .map((p) =>
                  p
                    .slice(1, -1)
                    .replace(/\\([()\\])/g, '$1')
                    .replace(/[^\x20-\x7E]/g, ' ')
                )
                .join('');
              if (joined.trim()) decodedChunks.push(joined.trim());
            }
          }
        }
        const literalMatches = str.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g);
        if (literalMatches && literalMatches.length > 0) {
          decodedChunks.push(
            literalMatches
              .map((m) =>
                m
                  .replace(/\)\s*(?:Tj|'|")$/, ')')
                  .slice(1, -1)
                  .replace(/\\([()\\])/g, '$1')
                  .replace(/[^\x20-\x7E]/g, ' ')
              )
              .join(' ')
          );
        } else {
          const allLiterals = str.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
          if (allLiterals && allLiterals.length > 0) {
            decodedChunks.push(
              allLiterals
                .map((m) =>
                  m
                    .slice(1, -1)
                    .replace(/\\([()\\])/g, '$1')
                    .replace(/[^\x20-\x7E]/g, ' ')
                )
                .join(' ')
            );
          }
        }
      }
      if (decodedChunks.join('\n').length > 24000) break;
    }

    // Also inspect uncompressed literal strings directly inside the PDF body
    const rawLiterals = rawLatin.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|TJ|'|")/g);
    if (rawLiterals && rawLiterals.length > 0) {
      rawReadableChunks.push(
        rawLiterals
          .map((m) =>
            m
              .replace(/\)\s*(?:Tj|TJ|'|")$/, ')')
              .slice(1, -1)
              .replace(/\\([()\\])/g, '$1')
              .replace(/[^\x20-\x7E]/g, ' ')
          )
          .join(' ')
      );
    }
    if (decodedChunks.length === 0 && rawReadableChunks.length === 0) {
      rawReadableChunks.push(rawLatin.replace(/[^\x20-\x7E\r\n]+/g, ' ').slice(0, 12000));
    }
  } catch {
    // Ignore PDF stream decode issues
  }
  return [...decodedChunks, ...rawReadableChunks]
    .join('\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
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

  // 2. FT / Reference patterns (CBE FT..., CBE Reference No. (VAT Invoice No), Telebirr, CBE Birr, Coopay)
  if (!out.transactionId) {
    const ftMatch = combined.match(/\b(FT[A-Z0-9]{6,22})\b/i);
    if (ftMatch) {
      out.transactionId = ftMatch[1].toUpperCase();
      out.referenceNumber = out.transactionId;
    } else {
      const refMatch = combined.match(
        /(?:Transaction\s*(?:ID|No\.?|Number|Code)|Trx\s*(?:ID|No\.?)|Txn\s*ID|Reference\s*(?:No\.?|Number|ID)?(?:\s*\([^)]*\))?|Ref\.?\s*(?:No\.?|ID)|Receipt\s*(?:No\.?|Number)|Payment\s*Ref(?:erence)?|Confirmation\s*(?:No\.?|Code)|RRN)\s*[:=#-]?\s*([A-Z0-9-]{6,28})/i
      );
      if (refMatch) {
        const candidate = cleanTransactionCandidate(refMatch[1]);
        if (candidate) {
          out.transactionId = candidate;
          out.referenceNumber = candidate;
        }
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

  // 5. Payer / Payee / Receiver Account (supports colon OR table/newline layout without colon, plus CBE narration)
  const labelStop =
    '(?=\\s{2,}|\\s*\\n|\\s+(?:Account(?:\\s*No\\.?)?|Acc(?:ount)?|Branch|Payment\\s*Date|Transaction\\s*(?:Date|ID|Reference)|Reference\\s*No|Ref\\.?\\s*No|Date|Transferred\\s*Amount|Total\\s*Amount|Amount|Reason|Remark|Narration|Status|Commission|Receiver|Paid\\s*To|Payee|Beneficiary)\\b|$)';

  const payerMatch = combined.match(
    new RegExp(
      `(?:Payer(?:\\s*Name)?|Sender(?:\\s*Name)?|From\\s*Account\\s*Name|Source\\s*Account\\s*Name|Debited\\s*Customer|Paid\\s*By|Remitter|ከፋይ(?:\\s*ስም)?)\\s*(?:[:#-]|\\r?\\n|[ \\t]{1,})[ \\t]*([^\\r\\n]+?)${labelStop}`,
      'i'
    )
  );
  if (payerMatch) {
    const clean = payerMatch[1].replace(/^[:#\-\s]+/, '').trim();
    if (clean.length >= 2 && !/^1\*{2,}\d+$/.test(clean)) out.payerName = clean;
  }

  const payeeMatch = combined.match(
    new RegExp(
      `(?:Paid\\s*To|Payee(?:\\s*Name)?|Receiver(?:\\s*Name)?|Recipient(?:\\s*Name)?|Beneficiary(?:\\s*Name)?|Credited\\s*(?:Customer|Party(?:\\s*Name)?|Account\\s*Name)|Transfer\\s*To|To\\s*Account\\s*Name|Account\\s*Holder(?:\\s*Name)?|ተከፋይ(?:\\s*ስም)?|የተቀባይ\\s*ስም|ተቀባይ)\\s*(?:[:#-]|\\r?\\n|[ \\t]{1,})[ \\t]*([^\\r\\n]+?)${labelStop}`,
      'i'
    )
  );
  if (payeeMatch) {
    const clean = payeeMatch[1].replace(/^[:#\-\s]+/, '').trim();
    if (
      clean.length >= 2 &&
      !/^1\*{2,}\d+$/.test(clean) &&
      !/^commercial\s+bank\s+of\s+ethiopia$/i.test(clean)
    ) {
      out.payeeName = clean;
    }
  }

  if (!out.payeeName) {
    const narrationMatch = combined.match(
      /(?:debited\s+from\s+.+?\s+for|transferred\s+(?:ETB|Birr)?[\d,.\s]+\s+to)\s+([A-Z\p{L}][^\r\n,;]{2,80}?)(?=\s+(?:on\s+\d|with\s+transaction|Account|ETB|\(|-\s*ETB)|$)/iu
    );
    if (narrationMatch) {
      const clean = narrationMatch[1].replace(/[-–]\s*$/, '').trim();
      if (clean.length >= 2) out.payeeName = clean;
    }
  }

  // Extract destination account ONLY from explicit receiver-account labels OR after a Receiver/Paid To section
  const acctTokenPattern = '(\\d{1,6}\\*{2,}\\d{3,6}|\\*{2,}\\d{4,6}|10\\d{10,14}|\\d{10,16})';
  const explicitReceiverAcctMatch = combined.match(
    new RegExp(
      `(?:Receiver\\s*Account(?:\\s*No\\.?)?|Beneficiary\\s*Account(?:\\s*No\\.?)?|Credited\\s*Account(?:\\s*No\\.?)?|To\\s*Account(?:\\s*No\\.?)?|Paid\\s*To\\s*Account(?:\\s*No\\.?)?|Bank\\s*Account\\s*Number)\\s*(?:[:#-]|\\r?\\n|\\s)+${acctTokenPattern}`,
      'i'
    )
  );
  if (explicitReceiverAcctMatch) {
    out.payeeAccountNumber = explicitReceiverAcctMatch[1].trim();
  } else {
    const receiverSectionMatch = combined.match(
      /(?:Paid\s*To|Payee|Receiver|Recipient|Beneficiary|Credited|Transfer\s*To|ተከፋይ|ተቀባይ)[\s\S]{0,220}/i
    );
    if (receiverSectionMatch) {
      const sectionAcctMatch = receiverSectionMatch[0].match(
        new RegExp(`(?:Account(?:\\s*No\\.?)?|Acc(?:ount)?\\s*(?:No\\.?)?)\\s*(?:[:#-]|\\r?\\n|\\s)+${acctTokenPattern}`, 'i')
      );
      if (sectionAcctMatch) {
        out.payeeAccountNumber = sectionAcctMatch[1].trim();
      }
    }
  }

  return out;
}

function isFatalAuthOrPayloadError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    msg.includes('401') ||
    msg.includes('403')
  );
}

const MAX_BASE64_LENGTH = 14 * 1024 * 1024; // ~10.5 MB binary file
const MAX_DOWNLOAD_BYTES = 10.5 * 1024 * 1024;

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

async function fetchReceiptFromUrlSafely(
  rawUrl: string
): Promise<{ buffer: Buffer; mimeType: string | null }> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    throw new Error('Invalid receipt attachment URL.');
  }
  if (parsedUrl.protocol !== 'https:' || isDisallowedHostnameOrIp(parsedUrl.hostname)) {
    throw new Error('Only public HTTPS receipt URLs can be fetched on the server.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      signal: controller.signal,
      redirect: 'follow',
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch stored receipt (${response.status}).`);
    }
    const contentLen = Number(response.headers.get('content-length') || '0');
    if (Number.isFinite(contentLen) && contentLen > MAX_DOWNLOAD_BYTES) {
      throw new Error('Stored receipt exceeds maximum size limit.');
    }
    const arrBuf = await response.arrayBuffer();
    if (arrBuf.byteLength === 0 || arrBuf.byteLength > MAX_DOWNLOAD_BYTES) {
      throw new Error('Stored receipt file is empty or exceeds maximum supported size.');
    }
    const headerMime = (response.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    return {
      buffer: Buffer.from(arrBuf),
      mimeType: ALLOWED_MIME_TYPES.has(headerMime) ? headerMime : null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '20mb' }));

  app.post(['/api/extract-receipt', '/api/extract-receipt/'], async (req, res) => {
    try {
      const body = req.body as Record<string, unknown> | undefined;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid request body.' });
        return;
      }

      const rawMime = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
      const rawFileName = typeof body.fileName === 'string' ? body.fileName : '';
      const rawBase64 = typeof body.base64Data === 'string' ? body.base64Data.trim() : '';
      const rawFileUrl = typeof body.fileUrl === 'string' ? body.fileUrl.trim() : '';
      const rawQrHint = typeof body.qrHint === 'string' ? body.qrHint.trim() : '';
      const hdMode = body.hdMode !== false;

      let fileBuffer: Buffer;
      let cleanBase64 = '';
      let detectedUrlMime: string | null = null;

      if (rawBase64) {
        const inlineMimeMatch = rawBase64.match(/^data:([^;]+);base64,/i);
        const inlineMime = inlineMimeMatch?.[1]?.trim().toLowerCase() || '';
        cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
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
        fileBuffer = Buffer.from(cleanBase64, 'base64');
        if (ALLOWED_MIME_TYPES.has(inlineMime)) {
          detectedUrlMime = inlineMime;
        }
      } else if (rawFileUrl) {
        try {
          const downloaded = await fetchReceiptFromUrlSafely(rawFileUrl);
          fileBuffer = downloaded.buffer;
          detectedUrlMime = downloaded.mimeType || inferMimeTypeFromFileName(rawFileUrl);
          cleanBase64 = fileBuffer.toString('base64');
        } catch (fetchErr) {
          res.status(400).json({
            error:
              fetchErr instanceof Error
                ? fetchErr.message
                : 'Unable to fetch stored receipt attachment.',
          });
          return;
        }
      } else {
        res.status(400).json({
          error: 'Receipt file is empty or missing.',
        });
        return;
      }

      const magicMime = inferMimeTypeFromBuffer(fileBuffer);
      const candidateMime =
        (ALLOWED_MIME_TYPES.has(rawMime) ? rawMime : '') ||
        magicMime ||
        detectedUrlMime ||
        inferMimeTypeFromFileName(rawFileName) ||
        '';

      if (!ALLOWED_MIME_TYPES.has(candidateMime)) {
        res.status(400).json({
          error: 'Unsupported receipt file type. Please upload PNG, JPG, WEBP, GIF, or PDF.',
        });
        return;
      }

      const normalizedMime = candidateMime === 'image/jpg' ? 'image/jpeg' : candidateMime;

      const pdfExtractedText =
        normalizedMime === 'application/pdf' ? extractTextFromPdfBuffer(fileBuffer) : '';
      const fallback = parseReceiptFallbackFromText(pdfExtractedText, rawQrHint);

      const ai = getGeminiClient();
      if (!ai) {
        if (fallback.transactionId || fallback.amount) {
          res.json({ ...fallback, scanMode: 'fallback' });
          return;
        }
        res.status(503).json({
          error:
            'Automatic receipt extraction service is unavailable because GEMINI_API_KEY is not configured.',
        });
        return;
      }

      const prompt = [
        'You are a high-precision HD Ethiopian bank & mobile money receipt OCR and verification parser (Commercial Bank of Ethiopia / CBE, Cooperative Bank of Oromia / Coopay, CBE Birr, Telebirr, Bank of Abyssinia, Dashen, Awash, Nib, Zemen, Wegagen, Hibret).',
        'Inspect the entire high-resolution receipt image or PDF carefully—every header, table row, small gray subtitle, stamp, footer, QR code text, English label, and Amharic label (ትራንዛክሽን ID, ሪፈረንስ, የግብይት መለያ, ደረሰኝ ቁጥር, ከፋይ, ተከፋይ, ቀን, ኮሚሽን)—and extract EXACT values without guessing or swapping fields:',
        '1. transactionId: Primary Transaction ID / FT number / Trx ID / Reference Code / Confirmation No (for example FT25344K9L1M, FT26..., COOP..., Telebirr Transaction Number like BJE..., CBE Birr Txn ID, etc.). In CBE receipts, inspect "Reference No. (VAT Invoice No)" or "FT..." carefully! Prefer the FT... transaction code when both FT and another invoice/ref exist. Never return a bank account number (e.g. 1000...) or phone number (09...) as transactionId. If a QR URL contains ?id=FT..., extract that exact FT code.',
        '2. referenceNumber: Reference Number / Ref No / RRN / Payment Reference / VAT Invoice No printed on the receipt (or copy transactionId if only one transaction code is printed).',
        '3. amount: Total numeric amount debited from the payer account in ETB / Birr INCLUDING bank commission/service charge/VAT (number only, no commas; e.g. 505.75 or 500). Use 0 only if completely unreadable.',
        '4. transferredAmount: Numeric principal amount transferred to the beneficiary EXCLUDING bank commission/service charge/VAT (if itemized separately; else 0).',
        '5. bankCommission: Exact numeric sum of bank service fee / commission + VAT charged on top of the transfer (e.g. Commission 5.00 + VAT 0.75 = 5.75). Use 0 if none or not itemized.',
        '6. payerName: Exact Payer / Sender / From Account Holder / Debited Customer / Paid By full name printed on the receipt (NEVER the bank name and NEVER the receiver/Paid To).',
        '7. payeeName: Exact Paid To / Receiver / Payee / Recipient / Beneficiary / Credited Customer / To Account Holder name printed on the receipt (on CBE receipts look carefully at the "Receiver" row, "Paid To" row, or "... debited from [Payer] for [Payee]"; on Telebirr look at "Account Holder Name" / "Receiver Name" / "To"). Never return the bank name ("Commercial Bank of Ethiopia") as payeeName and never copy payerName into payeeName.',
        '8. payeeAccountNumber: Exact destination / Receiver / Paid To bank account number printed below Receiver or Paid To (keep exact digits or masked format like 1****3898, 1000****3898, or 1000772333898; do NOT return the Payer account).',
        '9. paymentDate: Exact payment/transaction date normalized strictly to YYYY-MM-DD (never swap day and month: Ethiopian receipts commonly use DD/MM/YYYY or DD-MMM-YYYY). Empty string if unreadable.',
        '10. bankChannel: "CBE" if Commercial Bank of Ethiopia / CBE Birr, "Coop" if Cooperative Bank of Oromia / Coopay, else empty string.',
        rawQrHint ? `Hint decoded from QR code on the receipt: ${rawQrHint}` : '',
        pdfExtractedText
          ? `Text extracted from PDF stream:\n${pdfExtractedText.slice(0, 4500)}`
          : '',
        'Return a strictly valid JSON object matching the schema.',
      ]
        .filter(Boolean)
        .join('\n');

      const extractionSchema = {
        type: Type.OBJECT,
        properties: {
          transactionId: {
            type: Type.STRING,
            description: 'Exact Transaction ID, FT number, or Trx No printed on the receipt.',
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
            description: 'Exact Payer / Sender / Debited Customer name printed on the receipt.',
          },
          payeeName: {
            type: Type.STRING,
            description: 'Exact Paid To / Payee / Receiver / Beneficiary name printed on the receipt.',
          },
          payeeAccountNumber: {
            type: Type.STRING,
            description: 'Destination / Paid To receiver account number printed on the receipt.',
          },
          paymentDate: {
            type: Type.STRING,
            description: 'Payment date strictly formatted as YYYY-MM-DD, or empty string.',
          },
          bankChannel: {
            type: Type.STRING,
            description: 'Detected bank channel: CBE, Coop, or empty string.',
          },
        },
      };

      const attempts: {
        model: string;
        thinkingLevel: ThinkingLevel;
        partResolution?: PartMediaResolutionLevel;
      }[] = hdMode
        ? [
            {
              model: 'gemini-4-hydrogen',
              thinkingLevel: ThinkingLevel.MEDIUM,
              partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH,
            },
            {
              model: 'gemini-3.5-flash-lite',
              thinkingLevel: ThinkingLevel.LOW,
              partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
            },
            {
              model: 'gemini-4-hydrogen',
              thinkingLevel: ThinkingLevel.LOW,
              partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
            },
            {
              model: 'gemini-3.5-flash-lite',
              thinkingLevel: ThinkingLevel.LOW,
            },
          ]
        : [
            {
              model: 'gemini-3.5-flash-lite',
              thinkingLevel: ThinkingLevel.LOW,
              partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
            },
            {
              model: 'gemini-4-hydrogen',
              thinkingLevel: ThinkingLevel.LOW,
            },
          ];

      let responseText: string | undefined;
      let lastError: unknown;
      let usedHdScan = false;
      let successfulAttemptIndex = -1;

      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i];
        try {
          const mediaPart = attempt.partResolution
            ? createPartFromBase64(cleanBase64, normalizedMime, attempt.partResolution)
            : {
                inlineData: {
                  mimeType: normalizedMime,
                  data: cleanBase64,
                },
              };

          const response = await ai.models.generateContent({
            model: attempt.model,
            contents: {
              parts: [mediaPart, { text: prompt }],
            },
            config: {
              thinkingConfig: { thinkingLevel: attempt.thinkingLevel },
              responseMimeType: 'application/json',
              responseSchema: extractionSchema,
            },
          });
          const candidateText = (response.text || '').trim();
          if (!candidateText) {
            throw new Error('Empty JSON response from receipt extraction model.');
          }
          responseText = candidateText;
          usedHdScan = Boolean(attempt.partResolution);
          successfulAttemptIndex = i;
          break;
        } catch (err) {
          lastError = err;
          if (isFatalAuthOrPayloadError(err) || i === attempts.length - 1) {
            if (fallback.transactionId || fallback.amount) {
              res.json({ ...fallback, scanMode: 'fallback' });
              return;
            }
            throw err;
          }
          await new Promise((r) => setTimeout(r, 200 * (i + 1)));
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
          res.json({ ...fallback, scanMode: 'fallback' });
          return;
        }
        if (lastError) throw lastError;
        res.status(502).json({
          error: 'Could not parse structured receipt details from the extraction service.',
        });
        return;
      }

      let payeeAccountNumber =
        cleanExtractedId(parsed.payeeAccountNumber) || fallback.payeeAccountNumber;
      let rawPayeeName = cleanExtractedId(parsed.payeeName);
      if (
        rawPayeeName &&
        /^(?:commercial\s+bank\s+of\s+ethiopia|cooperative\s+bank\s+of\s+oromia|telebirr|cbe\s+birr)$/i.test(
          rawPayeeName
        )
      ) {
        rawPayeeName = undefined;
      }
      let rawTxId = cleanTransactionCandidate(parsed.transactionId, payeeAccountNumber);
      let rawRefNo = cleanTransactionCandidate(parsed.referenceNumber, payeeAccountNumber);

      // Focused 2nd-Pass Hunt: if Pass 1 missed FT/Transaction ID OR missed Paid To / Receiver name,
      // run a dedicated high-detail OCR pass strictly targeting whichever critical fields are missing.
      const needsFtHunt = !rawTxId && !rawRefNo && !fallback.transactionId;
      const needsPayeeHunt = !rawPayeeName && !fallback.payeeName;
      if ((needsFtHunt || needsPayeeHunt) && hdMode) {
        const huntModels: {
          model: string;
          thinkingLevel: ThinkingLevel;
          partResolution: PartMediaResolutionLevel;
        }[] =
          successfulAttemptIndex === 0
            ? [
                {
                  model: 'gemini-3.5-flash-lite',
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
                },
                {
                  model: 'gemini-4-hydrogen',
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH,
                },
              ]
            : [
                {
                  model: 'gemini-4-hydrogen',
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_ULTRA_HIGH,
                },
                {
                  model: 'gemini-3.5-flash-lite',
                  thinkingLevel: ThinkingLevel.MEDIUM,
                  partResolution: PartMediaResolutionLevel.MEDIA_RESOLUTION_HIGH,
                },
              ];

        const huntSchema = {
          type: Type.OBJECT,
          properties: {
            transactionId: {
              type: Type.STRING,
              description:
                'Exact FT number, Reference No (VAT Invoice No), Transaction Number, Txn ID, RRN, or Receipt ID.',
            },
            referenceNumber: {
              type: Type.STRING,
              description: 'Exact secondary reference/invoice code if different.',
            },
            payeeName: {
              type: Type.STRING,
              description:
                'Exact Receiver / Paid To / Beneficiary / To Account Holder name (NOT the Payer and NOT the bank name).',
            },
            payeeAccountNumber: {
              type: Type.STRING,
              description:
                'Exact destination / Receiver / Paid To bank account number (e.g. 1****3898, 1000****3898, or 1000772333898).',
            },
            rawCodeLines: {
              type: Type.STRING,
              description: 'Exact verbatim line(s) containing Reference No / Transaction ID / FT code.',
            },
            rawPayeeLines: {
              type: Type.STRING,
              description: 'Exact verbatim line(s) containing Receiver / Paid To / Beneficiary name and account.',
            },
          },
        };

        const huntPrompt = [
          'FOCUS ON EXTRACTING THE EXACT MISSING RECEIPT FIELDS WITHOUT GUESSING:',
          needsFtHunt
            ? '- TRANSACTION ID / FT / REFERENCE NO: Look next to "Reference No.", "Reference No. (VAT Invoice No)", "Transaction Reference", "Transaction Number", "Txn ID", "RRN", "FT...", or "የግብይት መለያ / ሪፈረንስ ቁጥር". Never return an account or phone number.'
            : '',
          needsPayeeHunt
            ? '- PAID TO / RECEIVER NAME & ACCOUNT: Look at the "Receiver", "Paid To", "Payee", "Recipient", "Beneficiary", "Transfer To", "Credited Party", "To", or "ተከፋይ / ተቀባይ" row, OR the "... debited from [Payer] for [Payee]" narration text. Transcribe the exact recipient name and receiver account number (e.g. 1****3898 or 1000772333898). Do NOT copy the Payer name or the bank name.'
            : '',
          rawQrHint ? `QR hint: ${rawQrHint}` : '',
          pdfExtractedText ? `PDF text:\n${pdfExtractedText.slice(0, 3500)}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        for (const hunt of huntModels) {
          try {
            const mediaPart = createPartFromBase64(
              cleanBase64,
              normalizedMime,
              hunt.partResolution
            );
            const huntResp = await ai.models.generateContent({
              model: hunt.model,
              contents: {
                parts: [mediaPart, { text: huntPrompt }],
              },
              config: {
                thinkingConfig: { thinkingLevel: hunt.thinkingLevel },
                responseMimeType: 'application/json',
                responseSchema: huntSchema,
              },
            });
            const huntJson = JSON.parse(
              (huntResp.text || '{}')
                .trim()
                .replace(/^```(?:json)?\s*/i, '')
                .replace(/```\s*$/i, '')
                .trim()
            ) as Record<string, unknown>;

            const huntedPayeeAcct = cleanExtractedId(huntJson.payeeAccountNumber);
            if (!payeeAccountNumber && huntedPayeeAcct) {
              payeeAccountNumber = huntedPayeeAcct;
            }
            const rawPayeeParsed =
              typeof huntJson.rawPayeeLines === 'string'
                ? parseReceiptFallbackFromText(huntJson.rawPayeeLines)
                : {};
            let huntedPayee = cleanExtractedId(huntJson.payeeName);
            if (
              huntedPayee &&
              /^(?:commercial\s+bank\s+of\s+ethiopia|cooperative\s+bank\s+of\s+oromia|telebirr|cbe\s+birr)$/i.test(
                huntedPayee
              )
            ) {
              huntedPayee = undefined;
            }
            if (!rawPayeeName) {
              rawPayeeName = huntedPayee || rawPayeeParsed.payeeName;
            }
            if (!payeeAccountNumber && rawPayeeParsed.payeeAccountNumber) {
              payeeAccountNumber = rawPayeeParsed.payeeAccountNumber;
            }

            if (needsFtHunt) {
              const foundTx = cleanTransactionCandidate(huntJson.transactionId, payeeAccountNumber);
              const foundRef = cleanTransactionCandidate(huntJson.referenceNumber, payeeAccountNumber);
              const rawLineParsed =
                typeof huntJson.rawCodeLines === 'string'
                  ? parseReceiptFallbackFromText(huntJson.rawCodeLines)
                  : {};
              rawTxId = foundTx || rawLineParsed.transactionId || rawTxId;
              rawRefNo = foundRef || rawLineParsed.referenceNumber || rawRefNo;
            }

            const gotFt = !needsFtHunt || Boolean(rawTxId || rawRefNo);
            const gotPayee = !needsPayeeHunt || Boolean(rawPayeeName);
            if (gotFt && gotPayee) break;
          } catch {
            // Try next hunt model cleanly
          }
        }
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
        if (fallback.amount && fallback.amount > rawTransferred) {
          amount = fallback.amount;
        } else {
          amount = Math.round((rawTransferred + bankCommission) * 100) / 100;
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

      const transactionId = rawTxId || rawRefNo || fallback.transactionId;
      const referenceNumber = rawRefNo || rawTxId || fallback.referenceNumber;
      const payerName = cleanExtractedId(parsed.payerName) || fallback.payerName;
      const payeeName = rawPayeeName || fallback.payeeName;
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
        scanMode: usedHdScan ? 'hd' : 'standard',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Receipt extraction request failed.';
      res.status(502).json({ error: message });
    }
  });

  const httpServer = http.createServer(app);

  const distDir = path.resolve(__dirname, 'dist');
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.npm_lifecycle_event !== 'dev' && fs.existsSync(distDir));

  if (!isProd) {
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
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders(res, filePath) {
            if (
              filePath.endsWith(`${path.sep}index.html`) ||
              filePath.endsWith(`${path.sep}sw.js`) ||
              filePath.endsWith(`${path.sep}manifest.json`)
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            }
          },
        })
      );
      app.get('/{*splat}', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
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
