import React, { useState } from 'react';
import {
  Download,
  ExternalLink,
  FileText,
  Landmark,
  Maximize2,
  Receipt,
  X,
} from 'lucide-react';
import { Language, PaymentReceipt, ReceiptAttachmentItem } from '../types';
import { formatETB, getText } from '../i18n';
import { getReceiptAttachments } from '../utils/receiptUtils';

interface ReceiptAttachmentsViewerProps {
  lang: Language;
  receipt: PaymentReceipt;
  compact?: boolean;
}

export const ReceiptAttachmentsViewer: React.FC<ReceiptAttachmentsViewerProps> = ({
  lang,
  receipt,
  compact = false,
}) => {
  const [previewItem, setPreviewItem] = useState<ReceiptAttachmentItem | null>(null);
  const attachments = getReceiptAttachments(receipt);

  const derivedReceiptTotal =
    typeof receipt.receiptTotalAmount === 'number' && receipt.receiptTotalAmount > 0
      ? receipt.receiptTotalAmount
      : attachments.reduce((s, a) => s + (a.receiptTotalAmount || 0), 0);

  const derivedCommission =
    typeof receipt.bankCommissionAmount === 'number' && receipt.bankCommissionAmount >= 0
      ? receipt.bankCommissionAmount
      : derivedReceiptTotal > receipt.amount
      ? Math.round((derivedReceiptTotal - receipt.amount) * 100) / 100
      : attachments.reduce((s, a) => s + (a.bankCommission || 0), 0);

  return (
    <div className="space-y-3">
      {/* Payment & Bank Commission Breakdown Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs">
        <div>
          <span className="text-[11px] text-slate-500 block">
            {getText(
              lang,
              'ወደ ዕድር የሚገባ ክፍያ (ያለ ኮሚሽን)',
              'Credited Edir Payment (Excl. Commission)'
            )}
          </span>
          <span className="font-mono font-bold text-sm text-[#064E3B] tabular-nums">
            {formatETB(receipt.amount, lang)}
          </span>
        </div>
        <div>
          <span className="text-[11px] text-slate-500 block">
            {getText(
              lang,
              'በደረሰኝ ላይ ያለ ጠቅላላ (ኮሚሽን ጨምሮ)',
              'Receipt Total Paid (Incl. Commission)'
            )}
          </span>
          <span className="font-mono font-bold text-sm text-slate-900 tabular-nums">
            {derivedReceiptTotal > 0
              ? formatETB(derivedReceiptTotal, lang)
              : formatETB(receipt.amount + derivedCommission, lang)}
          </span>
        </div>
        <div>
          <span className="text-[11px] text-slate-500 block">
            {getText(lang, 'የባንክ ኮሚሽን ልዩነት', 'Bank Commission Difference')}
          </span>
          <span className="font-mono font-bold text-sm text-[#D97706] tabular-nums">
            {formatETB(derivedCommission, lang)}
          </span>
        </div>
      </div>

      {/* Attached Receipts Header */}
      <div className="flex items-center justify-between text-xs">
        <span className="inline-flex items-center gap-1.5 font-bold text-[#064E3B]">
          <Receipt className="w-3.5 h-3.5 text-[#047857]" />
          <span>
            {getText(
              lang,
              `የተያያዙ ደረሰኞች (${attachments.length})`,
              `Attached Receipts (${attachments.length})`
            )}
          </span>
        </span>
      </div>

      {attachments.length === 0 ? (
        <p className="text-xs text-slate-500 italic">
          {getText(
            lang,
            'ምንም የደረሰኝ ፋይል አልተያያዘም (በእጅ የገባ Ref ብቻ)።',
            'No receipt file attached (manual reference entry).'
          )}
        </p>
      ) : (
        <div
          className={`grid gap-3 ${
            attachments.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'
          }`}
        >
          {attachments.map((att, idx) => {
            const isImg = att.dataUrl.startsWith('data:image');
            const isPdf = att.dataUrl.startsWith('data:application/pdf');
            return (
              <div
                key={att.id || idx}
                className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#064E3B] truncate">
                      #{idx + 1} · {att.fileName || `Receipt ${idx + 1}`}
                    </p>
                    <p className="text-[11px] text-slate-600 font-mono flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                      <span className="inline-flex items-center gap-1 font-sans font-semibold text-slate-700">
                        <Landmark className="w-3 h-3 text-[#047857]" />
                        {att.channel}
                      </span>
                      <span>FT/Ref: {att.referenceNumber || att.extractedTransactionId || '-'}</span>
                      <span>{att.paymentDate || att.extractedPaymentDate || '-'}</span>
                    </p>
                  </div>
                  {att.dataUrl && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewItem(att)}
                        className="inline-flex items-center gap-1 px-2 py-1 bg-[#064E3B]/10 hover:bg-[#064E3B]/20 text-[#064E3B] text-[11px] font-semibold rounded-md cursor-pointer"
                      >
                        <Maximize2 className="w-3 h-3" />
                        <span>{getText(lang, 'አስፋ', 'Inspect')}</span>
                      </button>
                      <a
                        href={att.dataUrl}
                        download={att.fileName || `receipt-${idx + 1}`}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-slate-200 hover:bg-slate-50 text-slate-700 text-[11px] font-semibold rounded-md"
                        title={getText(lang, 'አውርድ', 'Download')}
                      >
                        <Download className="w-3 h-3" />
                      </a>
                    </div>
                  )}
                </div>

                {/* Extracted numbers & names per attachment */}
                <div className="flex flex-wrap gap-1.5 text-[11px] font-mono">
                  {typeof att.receiptTotalAmount === 'number' && att.receiptTotalAmount > 0 && (
                    <span className="px-2 py-0.5 bg-slate-100 text-slate-800 rounded">
                      {getText(lang, 'ደረሰኝ፡ ', 'Receipt: ')}
                      {formatETB(att.receiptTotalAmount, lang)}
                    </span>
                  )}
                  {typeof att.transferredAmount === 'number' && att.transferredAmount > 0 && (
                    <span className="px-2 py-0.5 bg-emerald-50 text-[#064E3B] rounded">
                      {getText(lang, 'የተላለፈ፡ ', 'Net: ')}
                      {formatETB(att.transferredAmount, lang)}
                    </span>
                  )}
                  {typeof att.bankCommission === 'number' && att.bankCommission > 0 && (
                    <span className="px-2 py-0.5 bg-amber-50 text-[#D97706] rounded">
                      {getText(lang, 'ኮሚሽን፡ ', 'Fee: ')}
                      {formatETB(att.bankCommission, lang)}
                    </span>
                  )}
                </div>

                {(att.extractedPayerName || att.extractedPayeeName) && (
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {att.extractedPayerName
                      ? `${getText(lang, 'ከፋይ፡', 'Payer:')} ${att.extractedPayerName}`
                      : ''}
                    {att.extractedPayerName && att.extractedPayeeName ? ' · ' : ''}
                    {att.extractedPayeeName
                      ? `${getText(lang, 'ተከፋይ፡', 'Payee:')} ${att.extractedPayeeName}`
                      : ''}
                  </p>
                )}

                {isImg && (
                  <button
                    type="button"
                    onClick={() => setPreviewItem(att)}
                    className="block w-full text-left cursor-zoom-in rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                  >
                    <img
                      src={att.dataUrl}
                      alt={att.fileName || `Receipt ${idx + 1}`}
                      className={`w-full object-contain ${compact ? 'max-h-36' : 'max-h-56'}`}
                    />
                  </button>
                )}

                {isPdf && (
                  <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 truncate">
                      <FileText className="w-4 h-4 text-[#D97706] shrink-0" />
                      <span className="truncate">{att.fileName || 'Receipt.pdf'}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setPreviewItem(att)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#064E3B] hover:bg-[#047857] text-white text-[11px] font-bold rounded cursor-pointer shrink-0"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>{getText(lang, 'PDF ክፈት', 'Open PDF')}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Full Lightbox Modal for Image or PDF Inspection */}
      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/75 flex items-center justify-center p-4"
          onClick={() => setPreviewItem(null)}
        >
          <div
            className="bg-white rounded-2xl max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-200">
              <div className="min-w-0">
                <p className="text-sm font-bold text-[#064E3B] truncate">
                  {previewItem.fileName} · {previewItem.channel}
                </p>
                <p className="text-xs text-slate-600 font-mono truncate">
                  FT/Ref: {previewItem.referenceNumber || '-'} · {previewItem.paymentDate || '-'}
                  {typeof previewItem.receiptTotalAmount === 'number'
                    ? ` · ${formatETB(previewItem.receiptTotalAmount, lang)}`
                    : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewItem.dataUrl}
                  download={previewItem.fileName || 'receipt'}
                  className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#064E3B] text-white text-xs font-semibold rounded-lg"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{getText(lang, 'አውርድ', 'Download')}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewItem(null)}
                  className="p-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[380px]">
              {previewItem.dataUrl.startsWith('data:application/pdf') ? (
                <iframe
                  src={previewItem.dataUrl}
                  title={previewItem.fileName || 'Receipt PDF'}
                  className="w-full h-[72vh] rounded-lg border border-slate-200 bg-white"
                />
              ) : (
                <img
                  src={previewItem.dataUrl}
                  alt={previewItem.fileName || 'Receipt Preview'}
                  className="max-w-full max-h-[75vh] object-contain rounded-lg"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
