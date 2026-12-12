import jsQR from 'jsqr';
import { EdirState, PaymentReceipt, ReceiptAttachmentItem } from '../types';

export interface ReceiptExtractionResult {
  ok: boolean;
  amount?: number;
  transferredAmount?: number;
  bankCommission?: number;
  transactionId?: string;
  referenceNumber?: string;
  payerName?: string;
  payeeName?: string;
  payeeAccountNumber?: string;
  paymentDate?: string;
  bankChannel?: 'CBE' | 'Coop';
  scanMode?: 'hd' | 'standard' | 'fallback';
  error?: string;
}

export function getReceiptAttachments(r: PaymentReceipt): ReceiptAttachmentItem[] {
  if (r.attachments && r.attachments.length > 0) {
    return r.attachments;
  }
  if (!r.receiptDataUrl && !r.receiptFileName) {
    return [];
  }
  return [
    {
      id: `${r.id}-att-0`,
      fileName: r.receiptFileName || 'Receipt',
      dataUrl: r.receiptDataUrl || '',
      fileHash: r.fileHash,
      channel: r.channel,
      referenceNumber: r.referenceNumber,
      paymentDate: r.paymentDate,
      receiptTotalAmount: r.receiptTotalAmount ?? r.extractedAmount,
      transferredAmount: r.extractedAmount && r.bankCommissionAmount
        ? Math.max(0, Math.round((r.extractedAmount - r.bankCommissionAmount) * 100) / 100)
        : undefined,
      bankCommission: r.bankCommissionAmount,
      extractedTransactionId: r.extractedTransactionId,
      extractedReferenceNumber: r.extractedReferenceNumber,
      extractedPayerName: r.extractedPayerName,
      extractedPayeeName: r.extractedPayeeName,
      extractedPayeeAccount: r.extractedPayeeAccount,
      extractedPaymentDate: r.extractedPaymentDate,
    },
  ];
}

export interface DuplicateReceiptMatch {
  isDuplicate: boolean;
  reason: 'file_hash' | 'transaction_id' | 'receipt_fingerprint' | null;
  matchedValue?: string;
  existingReceipt?: PaymentReceipt;
}

export interface ReceiptConsistencyReport {
  hasPayerName: boolean;
  hasPayeeName: boolean;
  payeeMatchesEdir: boolean | null; // null if not extracted; false if clearly mismatched
  hasTransactionId: boolean;
  hasPaymentDate: boolean;
  amountMatchesSelected: boolean | null; // null if not extracted; false if amount differs
}

export interface AttachmentVerificationResult {
  ftStatus: 'verified' | 'missing' | 'duplicate';
  payerStatus: 'matched' | 'other_payer' | 'missing';
  paidToStatus: 'matched' | 'mismatch' | 'missing';
  dateStatus: 'valid' | 'invalid' | 'missing';
  duplicateMatch?: DuplicateReceiptMatch;
  overallStatus: 'verified' | 'warning' | 'error';
  issuesAm: string[];
  issuesEn: string[];
}

export function normalizeTransactionId(value: string): string {
  return value.trim().toUpperCase().replace(/[\s-]+/g, '');
}

export function normalizeReceiptName(value: string): string {
  const ethMap: Record<string, string> = {
    ሐ: 'ሀ', ሑ: 'ሁ', ሒ: 'ሂ', ሓ: 'ሃ', ሔ: 'ሄ', ሕ: 'ህ', ሖ: 'ሆ',
    ኀ: 'ሀ', ኁ: 'ሁ', ኂ: 'ሂ', ኃ: 'ሃ', ኄ: 'ሄ', ኅ: 'ህ', ኆ: 'ሆ',
    ሠ: 'ሰ', ሡ: 'ሱ', ሢ: 'ሲ', ሣ: 'ሳ', ሤ: 'ሴ', ሥ: 'ስ', ሦ: 'ሶ',
    ዐ: 'አ', ዑ: 'ኡ', ዒ: 'ኢ', ዓ: 'ኣ', ዔ: 'ኤ', ዕ: 'እ', ዖ: 'ኦ',
    ፀ: 'ጸ', ፁ: 'ጹ', ፂ: 'ጺ', ፃ: 'ጻ', ጼ: 'ጼ', ፅ: 'ጽ', ፆ: 'ጾ',
  };
  return value
    .trim()
    .toLowerCase()
    .split('')
    .map((ch) => ethMap[ch] || ch)
    .join('')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeReceiptDate(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return '';

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const mm = m.padStart(2, '0');
    const dd = d.padStart(2, '0');
    if (Number(mm) >= 1 && Number(mm) <= 12 && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${y}-${mm}-${dd}`;
    }
  }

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

  return trimmed.slice(0, 10);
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

function splitTxTokens(val?: string): string[] {
  if (!val) return [];
  return val
    .split(/[\/,;|\s]+/)
    .map((part) => normalizeTransactionId(part))
    .filter((v) => v.length >= 3);
}

export function findDuplicateReceipt(
  receipts: PaymentReceipt[],
  candidate: {
    fileHash?: string;
    transactionId?: string;
    extractedTransactionId?: string;
    extractedReferenceNumber?: string;
    payerName?: string;
    payeeName?: string;
    paymentDate?: string;
    amount?: number;
  }
): DuplicateReceiptMatch {
  const activeReceipts = (receipts || []).filter((r) => r.status !== 'rejected');

  // 1. Exact file attachment hash check (across top-level and all multi-attachments)
  if (candidate.fileHash) {
    const hashMatch = activeReceipts.find((r) => {
      if (r.fileHash && r.fileHash === candidate.fileHash) return true;
      return (r.attachments || []).some(
        (att) => att.fileHash && att.fileHash === candidate.fileHash
      );
    });
    if (hashMatch) {
      return {
        isDuplicate: true,
        reason: 'file_hash',
        matchedValue: hashMatch.referenceNumber,
        existingReceipt: hashMatch,
      };
    }
  }

  // 2. Transaction ID / Reference No check across both user-entered and OCR-extracted IDs & multi-attachments
  const candidateTxList = Array.from(
    new Set([
      ...splitTxTokens(candidate.transactionId),
      ...splitTxTokens(candidate.extractedTransactionId),
      ...splitTxTokens(candidate.extractedReferenceNumber),
    ])
  );

  if (candidateTxList.length > 0) {
    for (const r of activeReceipts) {
      const existingTxList = new Set<string>([
        ...splitTxTokens(r.referenceNumber),
        ...splitTxTokens(r.extractedTransactionId),
        ...splitTxTokens(r.extractedReferenceNumber),
      ]);
      for (const att of r.attachments || []) {
        for (const tok of splitTxTokens(att.referenceNumber)) existingTxList.add(tok);
        for (const tok of splitTxTokens(att.extractedTransactionId)) existingTxList.add(tok);
        for (const tok of splitTxTokens(att.extractedReferenceNumber)) existingTxList.add(tok);
      }
      const matched = candidateTxList.find((cTx) => existingTxList.has(cTx));
      if (matched) {
        return {
          isDuplicate: true,
          reason: 'transaction_id',
          matchedValue: matched || r.referenceNumber,
          existingReceipt: r,
        };
      }
    }
  }

  // 3. Composite metadata fingerprint check (Payer + Payee + Date + Amount)
  const candPayer = candidate.payerName
    ? normalizeReceiptName(candidate.payerName)
    : '';
  const candPayee = candidate.payeeName
    ? normalizeReceiptName(candidate.payeeName)
    : '';
  const candDate = candidate.paymentDate
    ? normalizeReceiptDate(candidate.paymentDate)
    : '';
  const candAmt =
    typeof candidate.amount === 'number' && Number.isFinite(candidate.amount)
      ? Math.round(candidate.amount * 100) / 100
      : 0;

  if (candPayer.length >= 3 && candDate.length === 10 && candAmt > 0) {
    const fpMatch = activeReceipts.find((r) => {
      const candidatesToCompare =
        r.attachments && r.attachments.length > 0
          ? r.attachments.map((att) => ({
              payer: att.extractedPayerName || r.extractedPayerName || r.memberNameEn || r.memberNameAm || '',
              payee: att.extractedPayeeName || r.extractedPayeeName || '',
              date: att.extractedPaymentDate || att.paymentDate || r.extractedPaymentDate || r.paymentDate || '',
              amt:
                typeof att.receiptTotalAmount === 'number' && att.receiptTotalAmount > 0
                  ? Math.round(att.receiptTotalAmount * 100) / 100
                  : typeof r.extractedAmount === 'number' && r.extractedAmount > 0
                  ? Math.round(r.extractedAmount * 100) / 100
                  : Math.round((r.amount || 0) * 100) / 100,
              ocrTx: normalizeTransactionId(
                att.extractedTransactionId || att.extractedReferenceNumber || att.referenceNumber || ''
              ),
            }))
          : [
              {
                payer: r.extractedPayerName || r.memberNameEn || r.memberNameAm || '',
                payee: r.extractedPayeeName || '',
                date: r.extractedPaymentDate || r.paymentDate || '',
                amt:
                  typeof r.extractedAmount === 'number' && r.extractedAmount > 0
                    ? Math.round(r.extractedAmount * 100) / 100
                    : Math.round((r.amount || 0) * 100) / 100,
                ocrTx: normalizeTransactionId(
                  r.extractedTransactionId || r.extractedReferenceNumber || ''
                ),
              },
            ];

      const candOcrTx = normalizeTransactionId(
        candidate.extractedTransactionId || candidate.extractedReferenceNumber || ''
      );

      return candidatesToCompare.some((ex) => {
        const exPayer = normalizeReceiptName(ex.payer);
        const exDate = normalizeReceiptDate(ex.date);
        if (
          exPayer !== candPayer ||
          exDate !== candDate ||
          Math.abs(ex.amt - candAmt) > 0.01
        ) {
          return false;
        }
        if (candPayee.length >= 3 && ex.payee) {
          const exPayee = normalizeReceiptName(ex.payee);
          if (
            exPayee &&
            exPayee !== candPayee &&
            !exPayee.includes(candPayee) &&
            !candPayee.includes(exPayee)
          ) {
            return false;
          }
        }
        if (candOcrTx.length >= 5 && ex.ocrTx.length >= 5 && candOcrTx !== ex.ocrTx) {
          return false;
        }
        return true;
      });
    });

    if (fpMatch) {
      return {
        isDuplicate: true,
        reason: 'receipt_fingerprint',
        matchedValue: `${candPayer} · ${candDate} · ${candAmt}`,
        existingReceipt: fpMatch,
      };
    }
  }

  return { isDuplicate: false, reason: null };
}

export interface CommissionValidationResult {
  ok: boolean;
  allHaveReceiptAmounts: boolean;
  receiptTotal: number;
  paymentAmount: number;
  difference: number;
  extractedCommissionTotal: number;
  effectiveCommission: number;
  errorAm?: string;
  errorEn?: string;
}

export function validateReceiptsCommissionRule(
  attachments: {
    receiptTotalAmount?: number;
    transferredAmount?: number;
    bankCommission?: number;
  }[],
  paymentAmount: number
): CommissionValidationResult {
  const cleanPayment = Math.round(Math.max(0, paymentAmount) * 100) / 100;
  if (!attachments || attachments.length === 0) {
    return {
      ok: true,
      allHaveReceiptAmounts: false,
      receiptTotal: 0,
      paymentAmount: cleanPayment,
      difference: 0,
      extractedCommissionTotal: 0,
      effectiveCommission: 0,
    };
  }

  const itemTotals = attachments.map((att) => {
    const tot =
      typeof att.receiptTotalAmount === 'number' && att.receiptTotalAmount > 0
        ? att.receiptTotalAmount
        : typeof att.transferredAmount === 'number' && att.transferredAmount > 0
        ? att.transferredAmount + (att.bankCommission || 0)
        : 0;
    return Math.round(tot * 100) / 100;
  });

  const allHaveReceiptAmounts = itemTotals.every((v) => v > 0);
  const receiptTotal = Math.round(itemTotals.reduce((s, v) => s + v, 0) * 100) / 100;

  const extractedCommissionTotal =
    Math.round(
      attachments.reduce((sum, att) => {
        if (typeof att.bankCommission === 'number' && att.bankCommission > 0) {
          return sum + att.bankCommission;
        }
        if (
          typeof att.receiptTotalAmount === 'number' &&
          typeof att.transferredAmount === 'number' &&
          att.receiptTotalAmount > att.transferredAmount &&
          att.transferredAmount > 0
        ) {
          return sum + (att.receiptTotalAmount - att.transferredAmount);
        }
        return sum;
      }, 0) * 100
    ) / 100;

  if (!allHaveReceiptAmounts || receiptTotal <= 0) {
    return {
      ok: true,
      allHaveReceiptAmounts,
      receiptTotal,
      paymentAmount: cleanPayment,
      difference: 0,
      extractedCommissionTotal,
      effectiveCommission: extractedCommissionTotal,
    };
  }

  const diff = Math.round((receiptTotal - cleanPayment) * 100) / 100;

  // 1. Receipt total cannot be less than the selected Edir payment amount
  if (diff < -0.5) {
    return {
      ok: false,
      allHaveReceiptAmounts,
      receiptTotal,
      paymentAmount: cleanPayment,
      difference: diff,
      extractedCommissionTotal,
      effectiveCommission: extractedCommissionTotal,
      errorAm: `በተያያዙት ደረሰኞች ላይ ያለው ጠቅላላ መጠን (${receiptTotal} ብር) ከተሞላው የክፍያ መጠን (${cleanPayment} ብር) ያነሰ ነው።`,
      errorEn: `Total receipt amount (${receiptTotal} ETB) is less than the selected payment amount (${cleanPayment} ETB).`,
    };
  }

  // 2. If bank commission was itemized on the receipt(s), the difference MUST match that commission
  if (extractedCommissionTotal > 0) {
    if (Math.abs(diff - extractedCommissionTotal) > 1.0) {
      return {
        ok: false,
        allHaveReceiptAmounts,
        receiptTotal,
        paymentAmount: cleanPayment,
        difference: diff,
        extractedCommissionTotal,
        effectiveCommission: extractedCommissionTotal,
        errorAm: `የደረሰኙ ጠቅላላ (${receiptTotal} ብር) እና የክፍያው መጠን (${cleanPayment} ብር) ልዩነት (${diff} ብር) ከባንኩ ኮሚሽን (${extractedCommissionTotal} ብር) ውጭ ነው፤ እባክዎ የክፍያውን መጠን ያስተካክሉ።`,
        errorEn: `Difference (${diff} ETB) between receipt total (${receiptTotal} ETB) and payment (${cleanPayment} ETB) must equal only the bank commission (${extractedCommissionTotal} ETB).`,
      };
    }
    return {
      ok: true,
      allHaveReceiptAmounts,
      receiptTotal,
      paymentAmount: cleanPayment,
      difference: diff,
      extractedCommissionTotal,
      effectiveCommission: Math.max(0, diff),
    };
  }

  // 3. No explicit commission line itemized: difference must still stay strictly within realistic Ethiopian bank commission limits
  const maxAllowedCommission = Math.max(
    25,
    Math.min(200, Math.round(cleanPayment * 0.05 * 100) / 100)
  );
  if (diff > maxAllowedCommission) {
    return {
      ok: false,
      allHaveReceiptAmounts,
      receiptTotal,
      paymentAmount: cleanPayment,
      difference: diff,
      extractedCommissionTotal: 0,
      effectiveCommission: Math.max(0, diff),
      errorAm: `በደረሰኙ ላይ ያለው ገንዘብ (${receiptTotal} ብር) እና የተሞላው ክፍያ (${cleanPayment} ብር) ልዩነት (${diff} ብር) ከባንክ ኮሚሽን በላይ ነው፤ እባክዎ የሚከፈለውን የክፍያ አይነት መጠን ያስተካክሉ።`,
      errorEn: `Difference (${diff} ETB) between receipt total (${receiptTotal} ETB) and payment amount (${cleanPayment} ETB) exceeds normal bank commission; adjust the payment amount.`,
    };
  }

  return {
    ok: true,
    allHaveReceiptAmounts,
    receiptTotal,
    paymentAmount: cleanPayment,
    difference: diff,
    extractedCommissionTotal: 0,
    effectiveCommission: Math.max(0, diff),
  };
}

function doesAccountMatchTarget(rawAcct: string, targetDigits: string): boolean {
  const trimmed = rawAcct.trim().replace(/[\s-]+/g, '');
  if (!trimmed || !targetDigits) return false;
  const masked = trimmed.match(/^(\d{1,6})[*xX#•]+(\d{3,6})$/);
  if (masked) {
    return targetDigits.startsWith(masked[1]) && targetDigits.endsWith(masked[2]);
  }
  const suffixMasked = trimmed.match(/^[*xX#•]+(\d{4,6})$/);
  if (suffixMasked) {
    return targetDigits.endsWith(suffixMasked[1]);
  }
  const cleanDigits = trimmed.replace(/\D+/g, '');
  if (cleanDigits.length < 4) return false;
  if (cleanDigits.length >= 8) {
    return targetDigits === cleanDigits || targetDigits.endsWith(cleanDigits);
  }
  return targetDigits.endsWith(cleanDigits);
}

function extractEmbeddedAccountCandidates(text: string): string[] {
  const candidates: string[] = [];
  const maskedMatches = text.match(/\b\d{1,6}[*xX#•]+\d{3,6}\b/g) || [];
  candidates.push(...maskedMatches);
  const longDigitMatches = text.match(/\b\d{8,16}\b/g) || [];
  candidates.push(...longDigitMatches);
  return candidates;
}

export function checkReceiptFieldsConsistency(params: {
  payerName?: string;
  payeeName?: string;
  payeeAccountNumber?: string;
  transactionId?: string;
  paymentDate?: string;
  extractedAmount?: number;
  expectedAmount: number;
  expectedPayeeName?: string;
  expectedCbeAccount?: string;
  expectedCoopAccount?: string;
}): ReceiptConsistencyReport {
  const hasPayerName = Boolean(params.payerName && params.payerName.trim().length >= 2);
  const hasPayeeName = Boolean(
    (params.payeeName && params.payeeName.trim().length >= 2) ||
      (params.payeeAccountNumber && params.payeeAccountNumber.trim().length >= 4)
  );
  const hasTransactionId = Boolean(
    params.transactionId && normalizeTransactionId(params.transactionId).length >= 3
  );
  const hasPaymentDate = Boolean(
    params.paymentDate && /^\d{4}-\d{2}-\d{2}$/.test(params.paymentDate.trim())
  );

  let payeeMatchesEdir: boolean | null = null;
  if (hasPayeeName) {
    const rawPayeeName = (params.payeeName || '').trim();
    const payeeNorm = normalizeReceiptName(rawPayeeName);
    const rawAcct = (params.payeeAccountNumber || '').trim();
    const cbeDigits = (params.expectedCbeAccount || '1000772333898').replace(/\D+/g, '');
    const coopDigits = (params.expectedCoopAccount || '1062700129895').replace(/\D+/g, '');

    const explicitAcctDigits = rawAcct.replace(/\D+/g, '');
    const hasExplicitAcct = explicitAcctDigits.length >= 4;
    const embeddedAccts = extractEmbeddedAccountCandidates(rawPayeeName);

    const anyAcctMatches =
      (hasExplicitAcct &&
        (doesAccountMatchTarget(rawAcct, cbeDigits) ||
          doesAccountMatchTarget(rawAcct, coopDigits))) ||
      embeddedAccts.some(
        (cand) =>
          doesAccountMatchTarget(cand, cbeDigits) ||
          doesAccountMatchTarget(cand, coopDigits)
      );

    const hasPayeeLetters = /[\p{L}]{2,}/u.test(rawPayeeName);
    const payeeTokens = new Set(payeeNorm.split(' ').filter((w) => w.length >= 2));
    const hasEdirWord = ['edir', 'iddir', 'meredaja', 'meredaj', 'እድር', 'ዕድር', 'መረዳጃ'].some((w) =>
      payeeNorm.includes(w)
    );
    const hasLocationWord = ['aleta', 'yealeta', 'wondo', 'አለታ', 'ወንዶ'].some((w) =>
      payeeNorm.includes(w)
    );
    const hasOrgNameToken = [
      'wotatoch',
      'wetatoch',
      'behulu',
      'bota',
      'meredaja',
      'meredaj',
      'youth',
      'youths',
      'mutual',
      'aid',
      'yma',
      'edir',
      'iddir',
      'ወጣቶች',
      'በሁሉ',
      'ቦታ',
      'መረዳጃ',
      'እድር',
      'ዕድር',
    ].some((w) => payeeNorm.includes(w));

    const hasTranslitEdirMatch =
      (hasLocationWord && hasOrgNameToken) ||
      payeeNorm.includes('wotatoch behulu') ||
      payeeNorm.includes('wetatoch behulu') ||
      payeeNorm.includes('behulu bota');

    const hasOrgContextWord = hasLocationWord || hasOrgNameToken;

    const expectedTokens = Array.from(
      new Set(
        normalizeReceiptName(params.expectedPayeeName || '')
          .split(' ')
          .filter((w) => w.length >= 3)
      )
    );
    const matchedExpectedTokens = expectedTokens.filter(
      (tok) => payeeTokens.has(tok) || payeeNorm.includes(tok)
    );
    const locationOnlyWords = new Set(['aleta', 'yealeta', 'wondo', 'አለታ', 'ወንዶ']);
    const hasNonLocationMatchedToken = matchedExpectedTokens.some(
      (tok) => !locationOnlyWords.has(tok)
    );

    const strongExpectedMatch =
      expectedTokens.length === 1
        ? matchedExpectedTokens.length === 1
        : expectedTokens.length >= 2 &&
          (matchedExpectedTokens.length >= 3 ||
            (matchedExpectedTokens.length >= 2 && hasNonLocationMatchedToken));

    const nameMatchesEdir =
      (hasEdirWord && hasOrgContextWord) || hasTranslitEdirMatch || strongExpectedMatch;

    if (hasPayeeLetters) {
      // Paid To name is present: reading the Edir's name is sufficient (even without account number);
      // if Paid To is another name, reject immediately as a wrong receipt.
      payeeMatchesEdir = nameMatchesEdir;
    } else if (hasExplicitAcct || embeddedAccts.length > 0) {
      payeeMatchesEdir = anyAcctMatches;
    } else {
      payeeMatchesEdir = false;
    }
  }

  let amountMatchesSelected: boolean | null = null;
  if (
    typeof params.extractedAmount === 'number' &&
    Number.isFinite(params.extractedAmount) &&
    params.extractedAmount > 0 &&
    params.expectedAmount > 0
  ) {
    amountMatchesSelected = Math.abs(params.extractedAmount - params.expectedAmount) <= 0.5;
  }

  return {
    hasPayerName,
    hasPayeeName,
    payeeMatchesEdir,
    hasTransactionId,
    hasPaymentDate,
    amountMatchesSelected,
  };
}

function doesNameMatchMember(
  extractedPayer: string,
  memberNameEn?: string,
  memberNameAm?: string
): boolean {
  const payerTokens = normalizeReceiptName(extractedPayer)
    .split(' ')
    .filter((t) => t.length >= 2);
  if (payerTokens.length === 0) return false;

  const refNames = [memberNameEn || '', memberNameAm || ''].filter(Boolean);
  for (const ref of refNames) {
    const refTokens = normalizeReceiptName(ref)
      .split(' ')
      .filter((t) => t.length >= 2);
    if (refTokens.length === 0) continue;
    const overlap = payerTokens.filter((pt) =>
      refTokens.some((rt) => rt === pt || (pt.length >= 4 && rt.startsWith(pt)) || (rt.length >= 4 && pt.startsWith(rt)))
    );
    if (overlap.length >= 2 || (payerTokens.length === 1 && overlap.length === 1 && payerTokens[0].length >= 4)) {
      return true;
    }
  }
  return false;
}

export function verifyReceiptAttachment(params: {
  attachment: {
    fileHash?: string;
    referenceNumber?: string;
    extractedTransactionId?: string;
    extractedReferenceNumber?: string;
    extractedPayerName?: string;
    extractedPayeeName?: string;
    extractedPayeeAccount?: string;
    paymentDate?: string;
    extractedPaymentDate?: string;
    receiptTotalAmount?: number;
    transferredAmount?: number;
  };
  memberNameAm?: string;
  memberNameEn?: string;
  expectedPayeeName?: string;
  expectedCbeAccount?: string;
  expectedCoopAccount?: string;
  existingReceipts?: PaymentReceipt[];
  excludeReceiptId?: string;
}): AttachmentVerificationResult {
  const att = params.attachment;
  const txVal = (
    att.referenceNumber ||
    att.extractedTransactionId ||
    att.extractedReferenceNumber ||
    ''
  ).trim();
  const normTx = normalizeTransactionId(txVal);

  const payerVal = (att.extractedPayerName || '').trim();
  const payeeVal = (att.extractedPayeeName || '').trim();
  const payeeAcct = (att.extractedPayeeAccount || '').trim();
  const dateRaw = (att.extractedPaymentDate || att.paymentDate || '').trim();
  const dateNorm = normalizeReceiptDate(dateRaw);

  const issuesAm: string[] = [];
  const issuesEn: string[] = [];

  // 1. FT / Transaction ID & Duplicate Check
  let ftStatus: AttachmentVerificationResult['ftStatus'] =
    normTx.length >= 4 ? 'verified' : 'missing';
  let duplicateMatch: DuplicateReceiptMatch | undefined;

  if (ftStatus === 'missing') {
    issuesAm.push('የFT / ትራንዛክሽን መለያ አልተነበበም');
    issuesEn.push('FT / Transaction ID not detected');
  } else if (params.existingReceipts && params.existingReceipts.length > 0) {
    const pool = params.excludeReceiptId
      ? params.existingReceipts.filter((r) => r.id !== params.excludeReceiptId)
      : params.existingReceipts;
    const dup = findDuplicateReceipt(pool, {
      fileHash: att.fileHash,
      transactionId: txVal,
      extractedTransactionId: att.extractedTransactionId,
      extractedReferenceNumber: att.extractedReferenceNumber,
      payerName: payerVal || undefined,
      payeeName: payeeVal || undefined,
      paymentDate: dateNorm || undefined,
      amount: att.receiptTotalAmount ?? att.transferredAmount,
    });
    if (dup.isDuplicate) {
      ftStatus = 'duplicate';
      duplicateMatch = dup;
      issuesAm.push(
        `ተደጋጋሚ ደረሰኝ ተገኝቷል (${dup.matchedValue || txVal})`
      );
      issuesEn.push(
        `Duplicate receipt detected (${dup.matchedValue || txVal})`
      );
    }
  }

  // 2. Payer Verification
  let payerStatus: AttachmentVerificationResult['payerStatus'] = 'missing';
  if (payerVal.length >= 2) {
    payerStatus = doesNameMatchMember(
      payerVal,
      params.memberNameEn,
      params.memberNameAm
    )
      ? 'matched'
      : 'other_payer';
  } else {
    issuesAm.push('የከፋይ (Payer) ስም አልተነበበም');
    issuesEn.push('Payer name not detected');
  }

  // 3. Paid To / Payee Verification (Account or Name against Edir)
  let paidToStatus: AttachmentVerificationResult['paidToStatus'] = 'missing';
  const consistency = checkReceiptFieldsConsistency({
    payerName: payerVal,
    payeeName: payeeVal,
    payeeAccountNumber: payeeAcct,
    transactionId: txVal,
    paymentDate: dateNorm,
    expectedAmount: 0,
    expectedPayeeName: params.expectedPayeeName,
    expectedCbeAccount: params.expectedCbeAccount,
    expectedCoopAccount: params.expectedCoopAccount,
  });

  if (consistency.payeeMatchesEdir === true) {
    paidToStatus = 'matched';
  } else if (consistency.payeeMatchesEdir === false) {
    paidToStatus = 'mismatch';
    issuesAm.push(`የተሳሳተ ደረሰኝ — ተከፋይ ሌላ ስም ነው (${payeeVal || payeeAcct})`);
    issuesEn.push(`Wrong receipt — Paid To is a different account (${payeeVal || payeeAcct})`);
  } else {
    issuesAm.push('የተከፋይ (Paid To) ስም/አካውንት አልተነበበም');
    issuesEn.push('Paid To / Payee details not detected');
  }

  // 4. Date Verification
  let dateStatus: AttachmentVerificationResult['dateStatus'] = 'missing';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateNorm)) {
    const [yStr, mStr, dStr] = dateNorm.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const d = Number(dStr);
    const maxYear = new Date().getFullYear() + 1;
    if (y >= 2016 && y <= maxYear && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      dateStatus = 'valid';
    } else {
      dateStatus = 'invalid';
      issuesAm.push(`የክፍያ ቀን ትክክል አይደለም (${dateNorm})`);
      issuesEn.push(`Invalid payment date (${dateNorm})`);
    }
  } else {
    issuesAm.push('የክፍያ ቀን አልተነበበም');
    issuesEn.push('Payment date not detected');
  }

  const hasError =
    ftStatus === 'duplicate' ||
    paidToStatus === 'mismatch' ||
    dateStatus === 'invalid';
  const hasWarning =
    ftStatus === 'missing' ||
    payerStatus === 'missing' ||
    paidToStatus === 'missing' ||
    dateStatus === 'missing';

  return {
    ftStatus,
    payerStatus,
    paidToStatus,
    dateStatus,
    duplicateMatch,
    overallStatus: hasError ? 'error' : hasWarning ? 'warning' : 'verified',
    issuesAm,
    issuesEn,
  };
}

export interface PaidToAuthorizationCheck {
  canAuthorize: boolean;
  hasMismatch: boolean;
  hasMissing: boolean;
  mismatchedValues: string[];
  reasonAm: string;
  reasonEn: string;
}

export function evaluateReceiptPaidToAuthorization(
  receipt: PaymentReceipt,
  state: EdirState
): PaidToAuthorizationCheck {
  const expectedPayeeName =
    state.billingConfig?.cbeAccountName || 'Aleta Wondo Youth Mutual Aid Edir';
  const expectedCbeAccount =
    state.billingConfig?.cbeAccountNumber || '1000772333898';
  const expectedCoopAccount =
    state.billingConfig?.coopAccountNumber || '1062700129895';

  const attachments = getReceiptAttachments(receipt);
  const targets =
    attachments.length > 0
      ? attachments
      : [
          {
            extractedTransactionId: receipt.extractedTransactionId,
            extractedReferenceNumber: receipt.extractedReferenceNumber,
            referenceNumber: receipt.referenceNumber,
            extractedPayerName: receipt.extractedPayerName,
            extractedPayeeName: receipt.extractedPayeeName,
            extractedPayeeAccount: receipt.extractedPayeeAccount,
            paymentDate: receipt.paymentDate,
            extractedPaymentDate: receipt.extractedPaymentDate,
            receiptTotalAmount: receipt.receiptTotalAmount ?? receipt.extractedAmount,
          },
        ];

  const results = targets.map((att) =>
    verifyReceiptAttachment({
      attachment: att,
      memberNameAm: receipt.memberNameAm,
      memberNameEn: receipt.memberNameEn,
      expectedPayeeName,
      expectedCbeAccount,
      expectedCoopAccount,
    })
  );

  const mismatchedValues = targets
    .filter((_, idx) => results[idx]?.paidToStatus === 'mismatch')
    .map((att) => att.extractedPayeeName || att.extractedPayeeAccount || '')
    .filter(Boolean);

  const hasMismatch = results.some((r) => r.paidToStatus === 'mismatch');
  const hasMissing = results.some((r) => r.paidToStatus === 'missing');
  const canAuthorize = results.length > 0 && !hasMismatch && !hasMissing;

  if (hasMismatch) {
    const label = mismatchedValues.length > 0 ? ` (${mismatchedValues.join(', ')})` : '';
    return {
      canAuthorize: false,
      hasMismatch: true,
      hasMissing,
      mismatchedValues,
      reasonAm: `የተሳሳተ ደረሰኝ${label} — ተከፋይ የዕድሩ ስም አይደለም፤ ውድቅ ያድርጉ።`,
      reasonEn: `Wrong receipt${label} — Paid To is not Edir; please Reject.`,
    };
  }

  if (hasMissing) {
    return {
      canAuthorize: false,
      hasMismatch: false,
      hasMissing: true,
      mismatchedValues: [],
      reasonAm: 'ተከፋይ (Paid To) አልተነበበም — በHD በድጋሚ ያንብቡ።',
      reasonEn: 'Paid To not detected — please re-scan in HD.',
    };
  }

  return {
    canAuthorize,
    hasMismatch: false,
    hasMissing: false,
    mismatchedValues: [],
    reasonAm: '',
    reasonEn: '',
  };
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

interface FallbackReceiptDetails {
  transactionId?: string;
  amount?: number;
  transferredAmount?: number;
  bankCommission?: number;
  paymentDate?: string;
  payerName?: string;
  payeeName?: string;
  payeeAccountNumber?: string;
  bankChannel?: 'CBE' | 'Coop';
}

function parseAmountCandidate(raw: string): number | undefined {
  const cleaned = raw.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  if (!cleaned) return undefined;
  const n = Number(cleaned[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : undefined;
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
          const ftMatch = val.match(/\b(FT[A-Z0-9]{6,22})/i);
          if (ftMatch) return ftMatch[1].toUpperCase();
          return val.trim();
        }
      }
    }
  } catch {
    // Continue to regex checks
  }

  // 2. Ethiopian bank FT / TT / COOP / Telebirr / CBE Birr / Reference patterns inside QR payload
  const ftMatch = clean.match(/\b(FT[A-Z0-9]{6,22})\b/i);
  if (ftMatch) return ftMatch[1].toUpperCase();

  const labeledMatch = clean.match(
    /(?:transaction\s*(?:id|no\.?|number|code)|trx\s*(?:id|no\.?)|txn\s*id|ref(?:erence)?\s*(?:no\.?|id|number)?(?:\s*\([^)]*\))?|receipt\s*(?:no\.?|number)|rrn)\s*[:=#-]?\s*([A-Z0-9-]{6,26})/i
  );
  if (labeledMatch) {
    const cand = labeledMatch[1].trim();
    if (!/^10\d{10,14}$/.test(cand) && !/^(?:\+?251|0)?9\d{8}$/.test(cand)) {
      return cand;
    }
  }

  if (/^[A-Z0-9-]{6,24}$/i.test(clean) && !/^10\d{10,14}$/.test(clean)) {
    return clean.toUpperCase();
  }

  return undefined;
}

function tryJsQrOnCrop(
  srcCanvas: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  threshold: number | null
): string | undefined {
  if (sw < 24 || sh < 24) return undefined;
  const pad = 24;
  const work = document.createElement('canvas');
  work.width = sw + pad * 2;
  work.height = sh + pad * 2;
  const wCtx = work.getContext('2d');
  if (!wCtx) return undefined;

  wCtx.fillStyle = '#FFFFFF';
  wCtx.fillRect(0, 0, work.width, work.height);
  wCtx.drawImage(srcCanvas, sx, sy, sw, sh, pad, pad, sw, sh);

  const imgData = wCtx.getImageData(0, 0, work.width, work.height);
  if (threshold !== null) {
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const v = lum < threshold ? 0 : 255;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
    }
  }
  const decoded = jsQR(imgData.data, work.width, work.height, {
    inversionAttempts: 'attemptBoth',
  });
  return decoded?.data?.trim() || undefined;
}

function scanJsQrMultiScale(
  sourceCanvas: HTMLCanvasElement,
  origWidth: number,
  origHeight: number
): string | undefined {
  const targetMaxDims = [1000, 1500, Math.max(origWidth, origHeight)];
  const triedDims = new Set<number>();

  for (const maxDim of targetMaxDims) {
    const clampedDim = Math.min(maxDim, Math.max(origWidth, origHeight));
    if (triedDims.has(clampedDim) && triedDims.size > 0) continue;
    triedDims.add(clampedDim);

    const scale = clampedDim / Math.max(origWidth || 1, origHeight || 1);
    const w = Math.max(1, Math.round(origWidth * scale));
    const h = Math.max(1, Math.round(origHeight * scale));

    let scaledCanvas = sourceCanvas;
    if (w !== origWidth || h !== origHeight) {
      scaledCanvas = document.createElement('canvas');
      scaledCanvas.width = w;
      scaledCanvas.height = h;
      const sCtx = scaledCanvas.getContext('2d');
      if (!sCtx) continue;
      sCtx.drawImage(sourceCanvas, 0, 0, w, h);
    }

    const regions: [number, number, number, number][] = [
      [0, 0, w, h],
      [Math.floor(w * 0.1), Math.floor(h * 0.45), Math.ceil(w * 0.8), Math.ceil(h * 0.55)],
      [0, Math.floor(h * 0.45), w, Math.ceil(h * 0.55)],
      [Math.floor(w * 0.1), Math.floor(h * 0.6), Math.ceil(w * 0.8), Math.ceil(h * 0.4)],
      [Math.floor(w * 0.1), Math.floor(h * 0.2), Math.ceil(w * 0.8), Math.ceil(h * 0.6)],
      [Math.floor(w * 0.45), Math.floor(h * 0.45), Math.ceil(w * 0.55), Math.ceil(h * 0.55)],
      [Math.floor(w * 0.45), 0, Math.ceil(w * 0.55), Math.ceil(h * 0.5)],
      [0, Math.floor(h * 0.5), Math.ceil(w * 0.55), Math.ceil(h * 0.5)],
    ];

    for (const threshold of [null, 140, 110, 175] as (number | null)[]) {
      for (const [rx, ry, rw, rh] of regions) {
        try {
          const hit = tryJsQrOnCrop(scaledCanvas, rx, ry, rw, rh, threshold);
          if (hit) return hit;
        } catch {
          // Continue scanning next region
        }
      }
    }
  }
  return undefined;
}

async function scanQrMultiEngine(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement,
  width: number,
  height: number
): Promise<string | undefined> {
  // 1. Native Chrome/Android BarcodeDetector (ML Kit hardware QR scanner)
  try {
    const DetectorCtor = (
      window as unknown as {
        BarcodeDetector?: new (opts?: { formats?: string[] }) => {
          detect: (src: ImageBitmapSource) => Promise<Array<{ rawValue?: string }>>;
        };
      }
    ).BarcodeDetector;
    if (DetectorCtor) {
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      for (const src of [img, canvas] as ImageBitmapSource[]) {
        try {
          const found = await detector.detect(src);
          const raw = found.find((b) => b.rawValue && b.rawValue.trim())?.rawValue?.trim();
          if (raw) return raw;
        } catch {
          // Try next source
        }
      }
    }
  } catch {
    // Fall back to jsQR below
  }

  // 2. Multi-scale padded jsQR fallback
  return scanJsQrMultiScale(canvas, width, height);
}

function parseEthiopianReceiptTextToDetails(
  text: string,
  qrDetails?: FallbackReceiptDetails
): FallbackReceiptDetails {
  const details: FallbackReceiptDetails = { ...(qrDetails || {}) };
  if (!text || !text.trim()) return details;

  if (!details.bankChannel) {
    if (/commercial\s+bank\s+of\s+ethiopia|cbe\s+birr|apps\.cbe\.com\.et/i.test(text)) {
      details.bankChannel = 'CBE';
    } else if (/cooperative\s+bank\s+of\s+oromia|coopay/i.test(text)) {
      details.bankChannel = 'Coop';
    }
  }

  if (!details.transactionId) {
    const ftMatch = text.match(/\b(FT[A-Z0-9]{6,22})\b/i);
    if (ftMatch) {
      details.transactionId = ftMatch[1].toUpperCase();
    } else {
      const refMatch = text.match(
        /(?:Transaction\s*(?:ID|No\.?|Number|Code)|Trx\s*(?:ID|No\.?)|Txn\s*ID|Reference\s*(?:No\.?|Number|ID)?(?:\s*\([^)]*\))?|Ref\.?\s*No\.?|Receipt\s*No\.?)\s*[:=#-]?\s*([A-Z0-9-]{6,26})/i
      );
      if (
        refMatch &&
        !/^10\d{10,14}$/.test(refMatch[1]) &&
        !/^(?:\+?251|0)?9\d{8}$/.test(refMatch[1])
      ) {
        details.transactionId = refMatch[1].trim();
      }
    }
  }

  const transferredMatch = text.match(
    /(?:Transferred\s*Amount|Principal\s*Amount|Net\s*Amount)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  if (transferredMatch && !details.transferredAmount) {
    details.transferredAmount = parseAmountCandidate(transferredMatch[1]);
  }

  const commMatch = text.match(
    /(?:Commission(?:\s*\+\s*VAT)?|Service\s*(?:Charge|Fee)|Bank\s*Charge|Transfer\s*Fee)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  const vatMatch = text.match(
    /(?:15%\s*VAT|VAT\s*(?:\(\d+%\))?|VAT\s*on\s*Commission)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  if ((commMatch || vatMatch) && details.bankCommission === undefined) {
    const commVal = commMatch ? parseAmountCandidate(commMatch[1]) ?? 0 : 0;
    const vatVal = vatMatch ? parseAmountCandidate(vatMatch[1]) ?? 0 : 0;
    details.bankCommission = Math.round((commVal + vatVal) * 100) / 100;
  }

  const totalMatch = text.match(
    /(?:Total\s*(?:Amount\s*Debited(?:\s*from\s*customer(?:'?s)?\s*account)?|Debited|Paid|Amount)|Debited\s*Amount)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
  );
  if (totalMatch) {
    details.amount = parseAmountCandidate(totalMatch[1]) ?? details.amount;
  } else if (!details.amount) {
    const amtMatch = text.match(
      /(?:Transferred\s*Amount|Paid\s*Amount|Amount|ETB|Birr)\s*[:#-]?\s*(?:ETB|Birr)?\s*([\d,]+\.\d{1,2}|\d[\d,]*)\b/i
    );
    if (amtMatch) {
      details.amount = parseAmountCandidate(amtMatch[1]);
    }
  }

  if (
    details.transferredAmount &&
    details.bankCommission !== undefined &&
    details.bankCommission > 0 &&
    (!details.amount || details.amount <= details.transferredAmount)
  ) {
    details.amount =
      Math.round((details.transferredAmount + details.bankCommission) * 100) / 100;
  }

  if (!details.paymentDate) {
    const dateMatch = text.match(
      /(?:Payment\s*Date|Transaction\s*(?:Date|Time)|Date\s*&\s*Time|Date)\s*[:#-]?\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{4})/i
    );
    if (dateMatch) {
      const norm = normalizeReceiptDate(dateMatch[1]);
      if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) details.paymentDate = norm;
    }
  }

  const labelStop =
    '(?=\\s{2,}|\\s*\\n|\\s+(?:Account(?:\\s*No\\.?)?|Acc(?:ount)?|Branch|Payment\\s*Date|Transaction\\s*(?:Date|ID|Reference)|Reference\\s*No|Ref\\.?\\s*No|Date|Transferred\\s*Amount|Total\\s*Amount|Amount|Reason|Remark|Narration|Status|Commission|Receiver|Paid\\s*To|Payee|Beneficiary)\\b|$)';

  if (!details.payerName) {
    const payerMatch = text.match(
      new RegExp(
        `(?:Payer(?:\\s*Name)?|Sender(?:\\s*Name)?|From\\s*Account\\s*Name|Source\\s*Account\\s*Name|Debited\\s*Customer|Paid\\s*By|Remitter|ከፋይ(?:\\s*ስም)?)\\s*(?:[:#-]|\\r?\\n|[ \\t]{1,})[ \\t]*([^\\r\\n]+?)${labelStop}`,
        'i'
      )
    );
    if (payerMatch) {
      const clean = payerMatch[1].replace(/^[:#\-\s]+/, '').trim();
      if (clean.length >= 2 && !/^1\*{2,}\d+$/.test(clean)) details.payerName = clean;
    }
  }

  if (!details.payeeName) {
    const payeeMatch = text.match(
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
        details.payeeName = clean;
      }
    }
  }

  if (!details.payeeName) {
    const narrationMatch = text.match(
      /(?:debited\s+from\s+.+?\s+for|transferred\s+(?:ETB|Birr)?[\d,.\s]+\s+to)\s+([A-Z\p{L}][^\r\n,;]{2,80}?)(?=\s+(?:on\s+\d|with\s+transaction|Account|ETB|\(|-\s*ETB)|$)/iu
    );
    if (narrationMatch) {
      const clean = narrationMatch[1].replace(/[-–]\s*$/, '').trim();
      if (clean.length >= 2) details.payeeName = clean;
    }
  }

  if (!details.payeeAccountNumber) {
    const acctTokenPattern = '(\\d{1,6}\\*{2,}\\d{3,6}|\\*{2,}\\d{4,6}|10\\d{10,14}|\\d{10,16})';
    const explicitReceiverAcctMatch = text.match(
      new RegExp(
        `(?:Receiver\\s*Account(?:\\s*No\\.?)?|Beneficiary\\s*Account(?:\\s*No\\.?)?|Credited\\s*Account(?:\\s*No\\.?)?|To\\s*Account(?:\\s*No\\.?)?|Paid\\s*To\\s*Account(?:\\s*No\\.?)?|Bank\\s*Account\\s*Number)\\s*(?:[:#-]|\\r?\\n|\\s)+${acctTokenPattern}`,
        'i'
      )
    );
    if (explicitReceiverAcctMatch) {
      details.payeeAccountNumber = explicitReceiverAcctMatch[1].trim();
    } else {
      const receiverSectionMatch = text.match(
        /(?:Paid\s*To|Payee|Receiver|Recipient|Beneficiary|Credited|Transfer\s*To|ተከፋይ|ተቀባይ)[\s\S]{0,220}/i
      );
      if (receiverSectionMatch) {
        const sectionAcctMatch = receiverSectionMatch[0].match(
          new RegExp(`(?:Account(?:\\s*No\\.?)?|Acc(?:ount)?\\s*(?:No\\.?)?)\\s*(?:[:#-]|\\r?\\n|\\s)+${acctTokenPattern}`, 'i')
        );
        if (sectionAcctMatch) {
          details.payeeAccountNumber = sectionAcctMatch[1].trim();
        }
      }
    }
  }

  return details;
}

async function createContrastUpscaledDataUrl(imageDataUrl: string): Promise<string | null> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.crossOrigin = 'anonymous';
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = imageDataUrl;
    });
    const maxDim = 2200;
    const scale = Math.min(2.2, maxDim / Math.max(img.width || 1, img.height || 1));
    const w = Math.max(1, Math.round(img.width * Math.max(1, scale)));
    const h = Math.max(1, Math.round(img.height * Math.max(1, scale)));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const d = imgData.data;
    for (let idx = 0; idx < d.length; idx += 4) {
      const lum = 0.299 * d[idx] + 0.587 * d[idx + 1] + 0.114 * d[idx + 2];
      // Boost mid-tone contrast cleanly for gray CBE labels without crushing anti-aliased fonts
      const boosted = Math.max(0, Math.min(255, Math.round((lum - 128) * 1.45 + 128)));
      d[idx] = boosted;
      d[idx + 1] = boosted;
      d[idx + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return null;
  }
}

async function runClientOcrFallback(
  imageDataUrl: string,
  qrDetails?: FallbackReceiptDetails
): Promise<FallbackReceiptDetails> {
  try {
    const { createWorker } = await import('tesseract.js');
    const worker = await createWorker('eng');
    try {
      const result = await worker.recognize(imageDataUrl);
      const ocrText = result?.data?.text || '';
      let merged = parseEthiopianReceiptTextToDetails(ocrText, qrDetails);
      if (!merged.payeeName || !merged.transactionId) {
        const enhancedUrl = await createContrastUpscaledDataUrl(imageDataUrl);
        if (enhancedUrl) {
          const pass2 = await worker.recognize(enhancedUrl);
          merged = parseEthiopianReceiptTextToDetails(pass2?.data?.text || '', merged);
        }
      }
      return merged;
    } finally {
      await worker.terminate().catch(() => {});
    }
  } catch {
    return qrDetails || {};
  }
}

function extractFallbackDetailsFromQrText(qrText?: string): FallbackReceiptDetails {
  if (!qrText) return {};
  const clean = qrText.trim();
  if (!clean) return {};

  const details: FallbackReceiptDetails = {
    transactionId: extractTransactionIdFromQrText(clean),
    bankChannel: /cbe/i.test(clean)
      ? 'CBE'
      : /coop/i.test(clean)
      ? 'Coop'
      : undefined,
  };

  try {
    if (/^https?:\/\//i.test(clean)) {
      const url = new URL(clean);
      const amtRaw =
        url.searchParams.get('amount') ||
        url.searchParams.get('amt') ||
        url.searchParams.get('total');
      if (amtRaw) {
        details.amount = parseAmountCandidate(amtRaw);
      }
      const dateRaw =
        url.searchParams.get('date') || url.searchParams.get('paymentDate');
      if (dateRaw) {
        const norm = normalizeReceiptDate(dateRaw);
        if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) details.paymentDate = norm;
      }
      const payerRaw = url.searchParams.get('payer') || url.searchParams.get('from');
      if (payerRaw && payerRaw.trim().length >= 2) details.payerName = payerRaw.trim();
      const payeeRaw = url.searchParams.get('payee') || url.searchParams.get('to');
      if (payeeRaw && payeeRaw.trim().length >= 2) details.payeeName = payeeRaw.trim();
    } else if (clean.startsWith('{') && clean.endsWith('}')) {
      const obj = JSON.parse(clean) as Record<string, unknown>;
      if (typeof obj.amount === 'number' || typeof obj.amount === 'string') {
        details.amount = parseAmountCandidate(String(obj.amount));
      }
      if (typeof obj.date === 'string') {
        const norm = normalizeReceiptDate(obj.date);
        if (/^\d{4}-\d{2}-\d{2}$/.test(norm)) details.paymentDate = norm;
      }
      if (typeof obj.payer === 'string' && obj.payer.trim().length >= 2) {
        details.payerName = obj.payer.trim();
      }
      if (typeof obj.payee === 'string' && obj.payee.trim().length >= 2) {
        details.payeeName = obj.payee.trim();
      }
    }
  } catch {
    // Ignore optional structured QR parsing errors
  }

  return details;
}

async function inflatePdfStreamInBrowser(bytes: Uint8Array): Promise<string | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const ds = new DecompressionStream(format);
      const stream = new Blob([copy.buffer]).stream().pipeThrough(ds);
      const outBuf = await new Response(stream).arrayBuffer();
      return new TextDecoder('latin1').decode(outBuf);
    } catch {
      // Try next deflate framing
    }
  }
  return null;
}

async function extractFallbackDetailsFromPdfBytes(
  buffer: ArrayBuffer
): Promise<FallbackReceiptDetails> {
  try {
    const rawBytes = new Uint8Array(buffer.slice(0, 1024 * 1024));
    const latin = new TextDecoder('latin1').decode(rawBytes);
    const decodedChunks: string[] = [];

    if (typeof DecompressionStream !== 'undefined') {
      const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
      let match: RegExpExecArray | null;
      while ((match = streamRegex.exec(latin)) !== null) {
        const startOffset = match.index + match[0].indexOf(match[1]);
        const endOffset = startOffset + match[1].length;
        const inflated = await inflatePdfStreamInBrowser(rawBytes.slice(startOffset, endOffset));
        if (inflated) {
          const tjArrays = inflated.match(/\[(?:[^[\]]|\([^()\\]*(?:\\.[^()\\]*)*\))*\]\s*TJ/g);
          if (tjArrays && tjArrays.length > 0) {
            for (const tj of tjArrays) {
              const parts = tj.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g);
              if (parts && parts.length > 0) {
                const joined = parts
                  .map((p) => p.slice(1, -1).replace(/\\([()\\])/g, '$1').replace(/[^\x20-\x7E]/g, ' '))
                  .join('');
                if (joined.trim()) decodedChunks.push(joined.trim());
              }
            }
          }
          const literals = inflated.match(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g);
          if (literals && literals.length > 0) {
            decodedChunks.push(
              literals
                .map((m) =>
                  m
                    .replace(/\)\s*(?:Tj|'|")$/, ')')
                    .slice(1, -1)
                    .replace(/\\([()\\])/g, '$1')
                    .replace(/[^\x20-\x7E]/g, ' ')
                )
                .join(' ')
            );
          }
        }
        if (decodedChunks.join('\n').length > 24000) break;
      }
    }

    const combinedText =
      decodedChunks.length > 0 ? decodedChunks.join('\n') : latin;
    return parseEthiopianReceiptTextToDetails(combinedText);
  } catch {
    return {};
  }
}

async function prepareReceiptPayload(file: File): Promise<{
  mimeType: string;
  base64Data: string;
  previewDataUrl: string;
  qrHint?: string;
  qrDetails?: FallbackReceiptDetails;
  pdfDetails?: FallbackReceiptDetails;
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
  const rawBase64 = commaIdx !== -1 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;
  let detectedMime = inferReceiptMimeType(file, mimeMatch?.[1]);
  if (!detectedMime || detectedMime === 'application/octet-stream') {
    const prefix = rawBase64.slice(0, 16);
    if (prefix.startsWith('JVBER')) detectedMime = 'application/pdf';
    else if (prefix.startsWith('iVBOR')) detectedMime = 'image/png';
    else if (prefix.startsWith('/9j/')) detectedMime = 'image/jpeg';
    else if (prefix.startsWith('UklGR')) detectedMime = 'image/webp';
    else if (prefix.startsWith('R0lGOD')) detectedMime = 'image/gif';
  }

  if (detectedMime === 'application/pdf') {
    const buffer = await file.arrayBuffer().catch(() => null);
    const pdfDetails = buffer ? await extractFallbackDetailsFromPdfBytes(buffer) : undefined;
    return {
      mimeType: detectedMime,
      base64Data: rawBase64,
      previewDataUrl: rawDataUrl,
      pdfDetails,
    };
  }

  if (detectedMime.startsWith('image/')) {
    let qrHint: string | undefined;
    let qrDetails: FallbackReceiptDetails | undefined;
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = reject;
        image.src = rawDataUrl;
      });

      const maxDim = 3600;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');

      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height);
        const decodedText = await scanQrMultiEngine(img, canvas, width, height);
        if (decodedText) {
          qrHint = decodedText;
          qrDetails = extractFallbackDetailsFromQrText(qrHint);
        }

        // Preserve original HD clarity up to ~4.8 MB; only re-encode oversized camera photos at 0.96 quality
        const isSmallEnough = rawBase64.length <= 6_500_000;
        const canSendRaw =
          isSmallEnough &&
          (detectedMime === 'image/png' ||
            detectedMime === 'image/jpeg' ||
            detectedMime === 'image/webp');

        if (!canSendRaw) {
          const compressed = canvas.toDataURL('image/jpeg', 0.96);
          const cIdx = compressed.indexOf(',');
          if (cIdx !== -1) {
            return {
              mimeType: 'image/jpeg',
              base64Data: compressed.slice(cIdx + 1),
              previewDataUrl: compressed,
              qrHint,
              qrDetails,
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
      previewDataUrl: rawDataUrl,
      qrHint,
      qrDetails,
    };
  }

  return {
    mimeType: detectedMime,
    base64Data: rawBase64,
    previewDataUrl: rawDataUrl,
  };
}

function buildFallbackResult(
  qrDetails?: FallbackReceiptDetails,
  pdfDetails?: FallbackReceiptDetails
): ReceiptExtractionResult | null {
  const tx = qrDetails?.transactionId || pdfDetails?.transactionId;
  const amount = qrDetails?.amount || pdfDetails?.amount;
  const transferredAmount = qrDetails?.transferredAmount || pdfDetails?.transferredAmount;
  const bankCommission = qrDetails?.bankCommission ?? pdfDetails?.bankCommission;
  const paymentDate = qrDetails?.paymentDate || pdfDetails?.paymentDate;
  const payerName = qrDetails?.payerName || pdfDetails?.payerName;
  const payeeName = qrDetails?.payeeName || pdfDetails?.payeeName;
  const payeeAccountNumber =
    qrDetails?.payeeAccountNumber || pdfDetails?.payeeAccountNumber;
  const bankChannel = qrDetails?.bankChannel || pdfDetails?.bankChannel;

  if (!tx && !amount && !paymentDate && !payerName && !payeeName) {
    return null;
  }

  return {
    ok: true,
    amount,
    transferredAmount,
    bankCommission,
    transactionId: tx,
    referenceNumber: tx,
    payerName,
    payeeName,
    payeeAccountNumber,
    paymentDate,
    bankChannel,
  };
}

export async function extractReceiptFields(
  file: File
): Promise<ReceiptExtractionResult> {
  let qrDetails: FallbackReceiptDetails | undefined;
  let pdfDetails: FallbackReceiptDetails | undefined;
  let qrHint: string | undefined;
  let mimeType = '';
  let previewDataUrl = '';

  try {
    const payload = await prepareReceiptPayload(file);
    qrDetails = payload.qrDetails;
    pdfDetails = payload.pdfDetails;
    qrHint = payload.qrHint;
    mimeType = payload.mimeType;
    previewDataUrl = payload.previewDataUrl;

    const res = await fetch('/api/extract-receipt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mimeType: payload.mimeType,
        base64Data: payload.base64Data,
        fileName: file.name,
        hdMode: true,
        ...(qrHint ? { qrHint } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      // If the API route itself isn't present on a static preview/CDN host (404/405), run real on-device QR + Tesseract OCR
      if ((res.status === 404 || res.status === 405) && mimeType.startsWith('image/') && previewDataUrl) {
        const ocrDetails = await runClientOcrFallback(previewDataUrl, qrDetails);
        const ocrResult = buildFallbackResult(ocrDetails, pdfDetails);
        if (ocrResult) return { ...ocrResult, scanMode: 'fallback' };
      }
      const fallback = buildFallbackResult(qrDetails, pdfDetails);
      if (fallback) return { ...fallback, scanMode: 'fallback' };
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
    const fallbackTx = qrDetails?.transactionId || pdfDetails?.transactionId;
    const resolvedTxId = serverTx || serverRef || fallbackTx;
    const resolvedRefNo = serverRef || serverTx || fallbackTx;

    const resolvedAmount =
      typeof data.amount === 'number' && data.amount > 0
        ? data.amount
        : qrDetails?.amount || pdfDetails?.amount;

    const resolvedTransferredAmount =
      typeof data.transferredAmount === 'number' && data.transferredAmount > 0
        ? data.transferredAmount
        : qrDetails?.transferredAmount || pdfDetails?.transferredAmount;

    const resolvedCommission =
      typeof data.bankCommission === 'number' && data.bankCommission >= 0
        ? data.bankCommission
        : qrDetails?.bankCommission ?? pdfDetails?.bankCommission;

    const resolvedDateRaw =
      typeof data.paymentDate === 'string' && data.paymentDate.trim()
        ? normalizeReceiptDate(data.paymentDate)
        : qrDetails?.paymentDate || pdfDetails?.paymentDate;

    const resolvedPayer =
      typeof data.payerName === 'string' && data.payerName.trim()
        ? data.payerName.trim()
        : qrDetails?.payerName || pdfDetails?.payerName;

    const resolvedPayee =
      typeof data.payeeName === 'string' && data.payeeName.trim()
        ? data.payeeName.trim()
        : qrDetails?.payeeName || pdfDetails?.payeeName;

    const resolvedChannel =
      data.bankChannel === 'CBE' || data.bankChannel === 'Coop'
        ? data.bankChannel
        : qrDetails?.bankChannel || pdfDetails?.bankChannel;

    const scanMode: ReceiptExtractionResult['scanMode'] =
      data.scanMode === 'hd' || data.scanMode === 'standard' || data.scanMode === 'fallback'
        ? data.scanMode
        : 'hd';

    const resolvedPayeeAccount =
      typeof data.payeeAccountNumber === 'string' && data.payeeAccountNumber.trim()
        ? data.payeeAccountNumber.trim()
        : qrDetails?.payeeAccountNumber || pdfDetails?.payeeAccountNumber;

    return {
      ok: true,
      amount: resolvedAmount,
      transferredAmount: resolvedTransferredAmount,
      bankCommission: resolvedCommission,
      transactionId: resolvedTxId,
      referenceNumber: resolvedRefNo,
      payerName: resolvedPayer,
      payeeName: resolvedPayee,
      payeeAccountNumber: resolvedPayeeAccount,
      paymentDate: resolvedDateRaw,
      bankChannel: resolvedChannel,
      scanMode,
    };
  } catch (err) {
    if (mimeType.startsWith('image/') && previewDataUrl) {
      const ocrDetails = await runClientOcrFallback(previewDataUrl, qrDetails);
      const ocrResult = buildFallbackResult(ocrDetails, pdfDetails);
      if (ocrResult) return { ...ocrResult, scanMode: 'fallback' };
    }
    const fallback = buildFallbackResult(qrDetails, pdfDetails);
    if (fallback) return { ...fallback, scanMode: 'fallback' };
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error extracting receipt.',
    };
  }
}

function mapServerExtractionPayload(
  data: Record<string, unknown>
): ReceiptExtractionResult {
  const serverTx =
    typeof data.transactionId === 'string' && data.transactionId.trim()
      ? data.transactionId.trim()
      : undefined;
  const serverRef =
    typeof data.referenceNumber === 'string' && data.referenceNumber.trim()
      ? data.referenceNumber.trim()
      : undefined;

  return {
    ok: true,
    amount: typeof data.amount === 'number' && data.amount > 0 ? data.amount : undefined,
    transferredAmount:
      typeof data.transferredAmount === 'number' && data.transferredAmount > 0
        ? data.transferredAmount
        : undefined,
    bankCommission:
      typeof data.bankCommission === 'number' && data.bankCommission >= 0
        ? data.bankCommission
        : undefined,
    transactionId: serverTx || serverRef,
    referenceNumber: serverRef || serverTx,
    payerName:
      typeof data.payerName === 'string' && data.payerName.trim()
        ? data.payerName.trim()
        : undefined,
    payeeName:
      typeof data.payeeName === 'string' && data.payeeName.trim()
        ? data.payeeName.trim()
        : undefined,
    payeeAccountNumber:
      typeof data.payeeAccountNumber === 'string' && data.payeeAccountNumber.trim()
        ? data.payeeAccountNumber.trim()
        : undefined,
    paymentDate:
      typeof data.paymentDate === 'string' && data.paymentDate.trim()
        ? normalizeReceiptDate(data.paymentDate)
        : undefined,
    bankChannel:
      data.bankChannel === 'CBE' || data.bankChannel === 'Coop'
        ? data.bankChannel
        : undefined,
    scanMode:
      data.scanMode === 'hd' || data.scanMode === 'standard' || data.scanMode === 'fallback'
        ? data.scanMode
        : 'hd',
  };
}

export async function extractReceiptFromDataUrl(
  dataUrl: string,
  fileName = 'receipt'
): Promise<ReceiptExtractionResult> {
  if (!dataUrl) {
    return { ok: false, error: 'Missing receipt attachment source.' };
  }

  // 1. Inline data: URL — decode directly into a File so client QR + PDF + HD OCR all run cleanly
  const inlineMatch = dataUrl.match(/^data:([^;]*);base64,(.+)$/i);
  if (inlineMatch) {
    try {
      const mimeType =
        (inlineMatch[1] || '').trim().toLowerCase() ||
        (fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
      const binStr = atob(inlineMatch[2].replace(/\s+/g, ''));
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      const file = new File([bytes], fileName, { type: mimeType });
      return await extractReceiptFields(file);
    } catch {
      // Fall back to direct API submission below
      try {
        const mimeType =
          (inlineMatch[1] || '').trim().toLowerCase() || 'image/png';
        const apiRes = await fetch('/api/extract-receipt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mimeType,
            base64Data: inlineMatch[2],
            fileName,
            hdMode: true,
          }),
        });
        const data = (await apiRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (!apiRes.ok) {
          if ((apiRes.status === 404 || apiRes.status === 405) && mimeType.startsWith('image/')) {
            const ocrDetails = await runClientOcrFallback(dataUrl);
            const ocrResult = buildFallbackResult(ocrDetails);
            if (ocrResult) return { ...ocrResult, scanMode: 'fallback' };
          }
          return {
            ok: false,
            error: typeof data.error === 'string' ? data.error : `HD extraction failed (${apiRes.status}).`,
          };
        }
        return mapServerExtractionPayload(data);
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'HD extraction failed.',
        };
      }
    }
  }

  // 2. Remote HTTPS URL (e.g. Firebase Storage download URL) — fetch via server proxy route to avoid CORS blocks
  if (/^https?:\/\//i.test(dataUrl)) {
    try {
      const apiRes = await fetch('/api/extract-receipt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileUrl: dataUrl,
          fileName,
          hdMode: true,
        }),
      });
      const data = (await apiRes.json().catch(() => ({}))) as Record<string, unknown>;
      if (apiRes.ok) {
        return mapServerExtractionPayload(data);
      }
      // Only return immediately on real server errors (503 missing key, 502 Gemini error, 400 invalid payload);
      // if 404/405 (route missing on static host) or local HTTP URL, continue to browser fallback below
      if (!dataUrl.startsWith('http://') && apiRes.status !== 404 && apiRes.status !== 405) {
        return {
          ok: false,
          error:
            typeof data.error === 'string'
              ? data.error
              : `HD extraction failed (${apiRes.status}).`,
        };
      }
    } catch {
      // Continue to browser fetch fallback below
    }
  }

  try {
    const res = await fetch(dataUrl);
    if (!res.ok) {
      return { ok: false, error: `Failed to fetch receipt attachment (${res.status}).` };
    }
    const blob = await res.blob();
    const mime =
      blob.type && blob.type !== 'application/octet-stream'
        ? blob.type
        : fileName.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : 'image/png';
    const file = new File([blob], fileName, { type: mime });
    return await extractReceiptFields(file);
  } catch (err) {
    // If CORS blocks fetch() on an image URL and API returned 404, try loading image or Tesseract directly
    if (!fileName.toLowerCase().endsWith('.pdf')) {
      const ocrDetails = await runClientOcrFallback(dataUrl);
      const ocrResult = buildFallbackResult(ocrDetails);
      if (ocrResult) return { ...ocrResult, scanMode: 'fallback' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to load receipt for HD scanning.',
    };
  }
}
