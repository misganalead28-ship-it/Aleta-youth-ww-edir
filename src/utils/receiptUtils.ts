import jsQR from 'jsqr';
import { PaymentReceipt } from '../types';

export interface ReceiptExtractionResult {
  ok: boolean;
  amount?: number;
  transactionId?: string;
  referenceNumber?: string;
  payerName?: string;
  paymentDate?: string;
  bankChannel?: 'CBE' | 'Coop';
  error?: string;
}

export interface DuplicateReceiptMatch {
  isDuplicate: boolean;
  reason: 'file_hash' | 'transaction_id' | null;
  existingReceipt?: PaymentReceipt;
}

export function normalizeTransactionId(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  if (typeof window !== 'undefined' && window.crypto?.subtle) {
    const hashBuffer = await window.crypto.subtle.digest('SHA-256', buffer);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Deterministic lightweight fallback if subtle crypto is unavailable in non-secure context
  const bytes = new Uint8Array(buffer);
  let h1 = 0xdeadbeef ^ bytes.length;
  let h2 = 0x41c6ce57 ^ bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return `fb-${(h1 >>> 0).toString(16)}-${(h2 >>> 0).toString(16)}-${bytes.length}`;
}

export function findDuplicateReceipt(
  receipts: PaymentReceipt[],
  candidate: { fileHash?: string; transactionId?: string }
): DuplicateReceiptMatch {
  const activeReceipts = (receipts || []).filter((r) => r.status !== 'rejected');

  if (candidate.fileHash) {
    const hashMatch = activeReceipts.find(
      (r) => r.fileHash && r.fileHash === candidate.fileHash
    );
    if (hashMatch) {
      return {
        isDuplicate: true,
        reason: 'file_hash',
        existingReceipt: hashMatch,
      };
    }
  }

  const normCandidateTx = candidate.transactionId
    ? normalizeTransactionId(candidate.transactionId)
    : '';

  if (normCandidateTx.length >= 3) {
    const txMatch = activeReceipts.find((r) => {
      const refNorm = normalizeTransactionId(r.referenceNumber || '');
      const extNorm = normalizeTransactionId(r.extractedTransactionId || '');
      return refNorm === normCandidateTx || (extNorm.length >= 3 && extNorm === normCandidateTx);
    });
    if (txMatch) {
      return {
        isDuplicate: true,
        reason: 'transaction_id',
        existingReceipt: txMatch,
      };
    }
  }

  return { isDuplicate: false, reason: null };
}

function inferReceiptMimeType(file: File, headerMime?: string): string {
  const raw = (headerMime || file.type || '').trim().toLowerCase();
  if (raw && raw !== 'application/octet-stream') {
    return raw === 'image/jpg' ? 'image/jpeg' : raw;
  }
  const lower = file.name.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  return raw || 'application/octet-stream';
}

function extractTransactionIdFromQrText(qrText: string): string | undefined {
  const clean = qrText.trim();
  if (!clean) return undefined;

  // 1. URL query parameter (e.g. CBE https://apps.cbe.com.et:100/?id=FT25344...)
  try {
    if (/^https?:\/\//i.test(clean)) {
      const url = new URL(clean);
      const paramKeys = ['id', 'trx', 'txid', 'tx', 'ref', 'reference', 'ft', 'receipt'];
      for (const k of paramKeys) {
        const val = url.searchParams.get(k);
        if (val && val.trim().length >= 5) {
          const ftMatch = val.match(/\b(FT[A-Z0-9]{8,14})/i);
          if (ftMatch) return ftMatch[1].toUpperCase();
          return val.trim();
        }
      }
    }
  } catch {
    // Continue to regex checks
  }

  // 2. Ethiopian bank FT / TT / COOP / Reference patterns inside QR payload
  const ftMatch = clean.match(/\b(FT[A-Z0-9]{8,16})\b/i);
  if (ftMatch) return ftMatch[1].toUpperCase();

  const labeledMatch = clean.match(
    /(?:transaction\s*id|trx\s*id|ref(?:erence)?\s*(?:no|id|#)?|receipt\s*no)\s*[:=#-]?\s*([A-Z0-9-]{6,26})/i
  );
  if (labeledMatch) return labeledMatch[1].trim();

  if (/^[A-Z0-9-]{6,24}$/i.test(clean)) {
    return clean.toUpperCase();
  }

  return undefined;
}

function extractFallbackRefFromPdfBytes(buffer: ArrayBuffer): string | undefined {
  try {
    const decoder = new TextDecoder('latin1');
    const text = decoder.decode(buffer.slice(0, 512 * 1024));
    const ftMatch = text.match(/\b(FT[A-Z0-9]{8,14})\b/);
    if (ftMatch) return ftMatch[1];
    const refMatch = text.match(
      /(?:Transaction\s*ID|Reference\s*No\.?|Ref\s*No\.?|Receipt\s*No\.?)\s*[:#-]?\s*([A-Z0-9-]{6,24})/i
    );
    if (refMatch) return refMatch[1];
  } catch {
    // Ignore fallback failure
  }
  return undefined;
}

async function prepareReceiptPayload(file: File): Promise<{
  mimeType: string;
  base64Data: string;
  qrHint?: string;
  qrTransactionId?: string;
  pdfFallbackRef?: string;
}> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Failed to read file.'));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });

  const commaIdx = rawDataUrl.indexOf(',');
  const header = commaIdx !== -1 ? rawDataUrl.slice(0, commaIdx) : '';
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const detectedMime = inferReceiptMimeType(file, mimeMatch?.[1]);
  const rawBase64 = commaIdx !== -1 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;

  if (detectedMime === 'application/pdf') {
    const buffer = await file.arrayBuffer().catch(() => null);
    const pdfFallbackRef = buffer ? extractFallbackRefFromPdfBytes(buffer) : undefined;
    return {
      mimeType: detectedMime,
      base64Data: rawBase64,
      pdfFallbackRef,
    };
  }

  if (detectedMime.startsWith('image/')) {
    let qrHint: string | undefined;
    let qrTransactionId: string | undefined;
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = rawDataUrl;
      });

      const maxDim = 2400;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        try {
          const imgData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imgData.data, width, height, {
            inversionAttempts: 'attemptBoth',
          });
          if (decoded?.data) {
            qrHint = decoded.data.trim();
            qrTransactionId = extractTransactionIdFromQrText(qrHint);
          }
        } catch {
          // QR decode unavailable or blocked; continue with OCR
        }

        // Keep original high-clarity pixels if file is reasonably sized; only compress oversized camera photos
        const isSmallEnough = rawBase64.length <= 3_500_000;
        const canSendRaw =
          isSmallEnough &&
          (detectedMime === 'image/png' ||
            detectedMime === 'image/jpeg' ||
            detectedMime === 'image/webp');

        if (!canSendRaw) {
          const compressed = canvas.toDataURL('image/jpeg', 0.93);
          const cIdx = compressed.indexOf(',');
          if (cIdx !== -1) {
            return {
              mimeType: 'image/jpeg',
              base64Data: compressed.slice(cIdx + 1),
              qrHint,
              qrTransactionId,
            };
          }
        }
      }
    } catch {
      // Fall back to raw data URL below
    }

    return {
      mimeType: detectedMime,
      base64Data: rawBase64,
      qrHint,
      qrTransactionId,
    };
  }

  return {
    mimeType: detectedMime,
    base64Data: rawBase64,
  };
}

export async function extractReceiptFields(
  file: File
): Promise<ReceiptExtractionResult> {
  let qrTransactionId: string | undefined;
  let pdfFallbackRef: string | undefined;
  let qrHint: string | undefined;

  try {
    const payload = await prepareReceiptPayload(file);
    qrTransactionId = payload.qrTransactionId;
    pdfFallbackRef = payload.pdfFallbackRef;
    qrHint = payload.qrHint;

    const res = await fetch('/api/extract-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType: payload.mimeType,
        base64Data: payload.base64Data,
        fileName: file.name,
        ...(qrHint ? { qrHint } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const fallbackId = qrTransactionId || pdfFallbackRef;
      if (fallbackId) {
        return {
          ok: true,
          transactionId: fallbackId,
          referenceNumber: fallbackId,
          bankChannel:
            qrHint && /cbe/i.test(qrHint)
              ? 'CBE'
              : qrHint && /coop/i.test(qrHint)
              ? 'Coop'
              : undefined,
        };
      }
      return {
        ok: false,
        error:
          typeof data.error === 'string'
            ? data.error
            : `Extraction failed (${res.status}).`,
      };
    }

    const serverTx =
      typeof data.transactionId === 'string' && data.transactionId.trim()
        ? data.transactionId.trim()
        : undefined;
    const serverRef =
      typeof data.referenceNumber === 'string' && data.referenceNumber.trim()
        ? data.referenceNumber.trim()
        : undefined;
    const resolvedTxId = serverTx || serverRef || qrTransactionId || pdfFallbackRef;
    const resolvedRefNo = serverRef || serverTx || qrTransactionId || pdfFallbackRef;

    const qrChannel =
      qrHint && /cbe/i.test(qrHint)
        ? 'CBE'
        : qrHint && /coop/i.test(qrHint)
        ? 'Coop'
        : undefined;

    return {
      ok: true,
      amount: typeof data.amount === 'number' ? data.amount : undefined,
      transactionId: resolvedTxId,
      referenceNumber: resolvedRefNo,
      payerName:
        typeof data.payerName === 'string' ? data.payerName : undefined,
      paymentDate:
        typeof data.paymentDate === 'string' ? data.paymentDate : undefined,
      bankChannel:
        data.bankChannel === 'CBE' || data.bankChannel === 'Coop'
          ? data.bankChannel
          : qrChannel,
    };
  } catch (err) {
    const fallbackId = qrTransactionId || pdfFallbackRef;
    if (fallbackId) {
      return {
        ok: true,
        transactionId: fallbackId,
        referenceNumber: fallbackId,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error extracting receipt.',
    };
  }
}
