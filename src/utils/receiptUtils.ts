import { PaymentReceipt } from '../types';

export interface ReceiptExtractionResult {
  ok: boolean;
  amount?: number;
  transactionId?: string;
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

async function readFileAsBase64Payload(
  file: File
): Promise<{ mimeType: string; base64Data: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('Failed to read file.'));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });

  if (file.type.startsWith('image/')) {
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = rawDataUrl;
      });
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const compressed = canvas.toDataURL('image/jpeg', 0.85);
        const commaIdx = compressed.indexOf(',');
        if (commaIdx !== -1) {
          return {
            mimeType: 'image/jpeg',
            base64Data: compressed.slice(commaIdx + 1),
          };
        }
      }
    } catch {
      // Fall back to raw data URL below
    }
  }

  const commaIdx = rawDataUrl.indexOf(',');
  const header = commaIdx !== -1 ? rawDataUrl.slice(0, commaIdx) : '';
  const mimeMatch = header.match(/^data:([^;]+);base64$/i);
  const mimeType =
    (mimeMatch?.[1] || file.type || 'application/octet-stream').toLowerCase();
  const base64Data = commaIdx !== -1 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;

  return { mimeType, base64Data };
}

export async function extractReceiptFields(
  file: File
): Promise<ReceiptExtractionResult> {
  try {
    const { mimeType, base64Data } = await readFileAsBase64Payload(file);
    const res = await fetch('/api/extract-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType,
        base64Data,
        fileName: file.name,
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      return {
        ok: false,
        error:
          typeof data.error === 'string'
            ? data.error
            : `Extraction failed (${res.status}).`,
      };
    }

    return {
      ok: true,
      amount: typeof data.amount === 'number' ? data.amount : undefined,
      transactionId:
        typeof data.transactionId === 'string' ? data.transactionId : undefined,
      payerName:
        typeof data.payerName === 'string' ? data.payerName : undefined,
      paymentDate:
        typeof data.paymentDate === 'string' ? data.paymentDate : undefined,
      bankChannel:
        data.bankChannel === 'CBE' || data.bankChannel === 'Coop'
          ? data.bankChannel
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error extracting receipt.',
    };
  }
}
