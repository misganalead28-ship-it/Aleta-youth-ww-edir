import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Landmark,
  Loader2,
  Maximize2,
  Receipt,
  ScanSearch,
  X,
} from 'lucide-react';
import {
  EdirState,
  Language,
  PaymentReceipt,
  ReceiptAttachmentItem,
} from '../types';
import { formatETB, getText } from '../i18n';
import {
  extractReceiptFromDataUrl,
  getReceiptAttachments,
  verifyReceiptAttachment,
} from '../utils/receiptUtils';

interface ReceiptAttachmentsViewerProps {
  lang: Language;
  receipt: PaymentReceipt;
  compact?: boolean;
  state?: EdirState;
  onUpdateReceiptExtraction?: (
    receiptId: string,
    updatedAttachments: ReceiptAttachmentItem[]
  ) => void;
}

export const ReceiptAttachmentsViewer: React.FC<ReceiptAttachmentsViewerProps> = ({
  lang,
  receipt,
  compact = false,
  state,
  onUpdateReceiptExtraction,
}) => {
  const [previewItem, setPreviewItem] = useState<ReceiptAttachmentItem | null>(
    null
  );
  const [hdScanning, setHdScanning] = useState(false);
  const [hdNotice, setHdNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [localOverrides, setLocalOverrides] = useState<
    Record<string, ReceiptAttachmentItem[]>
  >({});

  const attachments =
    localOverrides[receipt.id] || getReceiptAttachments(receipt);

  const expectedPayeeName =
    state?.billingConfig?.cbeAccountName || 'Aleta Wondo Youth Mutual Aid Edir';
  const expectedCbeAccount =
    state?.billingConfig?.cbeAccountNumber || '1000772333898';
  const expectedCoopAccount =
    state?.billingConfig?.coopAccountNumber || '1062700129895';

  const isPdfAttachment = (att: ReceiptAttachmentItem) => {
    const lowerUrl = att.dataUrl.toLowerCase();
    const lowerName = (att.fileName || '').toLowerCase();
    return (
      lowerUrl.startsWith('data:application/pdf') ||
      lowerName.endsWith('.pdf') ||
      lowerUrl.includes('.pdf?')
    );
  };

  const isImageAttachment = (att: ReceiptAttachmentItem) => {
    if (!att.dataUrl) return false;
    if (isPdfAttachment(att)) return false;
    return (
      att.dataUrl.startsWith('data:image') ||
      att.dataUrl.startsWith('http://') ||
      att.dataUrl.startsWith('https://')
    );
  };

  const handleRunHdScan = async () => {
    if (hdScanning || attachments.length === 0) return;
    const scannable = attachments.filter((a) => Boolean(a.dataUrl));
    if (scannable.length === 0) return;

    setHdScanning(true);
    setHdNotice(null);

    try {
      let updatedCount = 0;
      let firstError = '';
      const updated = await Promise.all(
        attachments.map(async (att) => {
          if (!att.dataUrl) return att;
          const res = await extractReceiptFromDataUrl(
            att.dataUrl,
            att.fileName || 'receipt'
          );
          if (!res.ok) {
            if (!firstError && res.error) firstError = res.error;
            return att;
          }
          updatedCount += 1;
          const nextTx =
            res.transactionId ||
            res.referenceNumber ||
            att.extractedTransactionId ||
            att.referenceNumber;
          const nextRef =
            res.referenceNumber ||
            res.transactionId ||
            att.extractedReferenceNumber ||
            att.referenceNumber;
          return {
            ...att,
            channel: res.bankChannel || att.channel,
            referenceNumber: nextTx || att.referenceNumber,
            paymentDate: res.paymentDate || att.paymentDate,
            receiptTotalAmount:
              res.amount && res.amount > 0
                ? res.amount
                : att.receiptTotalAmount,
            transferredAmount:
              res.transferredAmount && res.transferredAmount > 0
                ? res.transferredAmount
                : att.transferredAmount,
            bankCommission:
              typeof res.bankCommission === 'number'
                ? res.bankCommission
                : att.bankCommission,
            extractedTransactionId: nextTx || att.extractedTransactionId,
            extractedReferenceNumber: nextRef || att.extractedReferenceNumber,
            extractedPayerName: res.payerName || att.extractedPayerName,
            extractedPayeeName: res.payeeName || att.extractedPayeeName,
            extractedPayeeAccount:
              res.payeeAccountNumber || att.extractedPayeeAccount,
            extractedPaymentDate: res.paymentDate || att.extractedPaymentDate,
          };
        })
      );

      setLocalOverrides((prev) => ({ ...prev, [receipt.id]: updated }));
      if (updatedCount > 0) {
        onUpdateReceiptExtraction?.(receipt.id, updated);
        setHdNotice({
          type: 'success',
          text: getText(
            lang,
            `${updatedCount} ደረሰኝ(ኞች) በHD Scanning Mode ተነበው FT፣ ከፋይ፣ ተከፋይ እና ቀን ተረጋግጠዋል።`,
            `${updatedCount} receipt(s) scanned in HD mode — FT, Payer, Paid To, and Date verified.`
          ),
        });
      } else {
        setHdNotice({
          type: 'error',
          text: getText(
            lang,
            firstError
              ? `የHD ደረሰኝ ንባብ አልተሳካም (${firstError})።`
              : 'የHD ደረሰኝ ንባብ አልተሳካም፤ እባክዎ የደረሰኙን ምስል በአስፋ ይመልከቱ።',
            firstError
              ? `HD scan failed: ${firstError}`
              : 'HD scan could not read fields from the attachment; inspect the image directly.'
          ),
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setHdNotice({
        type: 'error',
        text: getText(
          lang,
          msg ? `በHD ንባብ ወቅት ስህተት አጋጥሟል (${msg})።` : 'በHD ንባብ ወቅት ስህተት አጋጥሟል።',
          msg ? `Error running HD scan: ${msg}` : 'Error occurred while running HD scan.'
        ),
      });
    } finally {
      setHdScanning(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Attached Receipts Header + HD Verification Action */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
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
        {attachments.some((a) => Boolean(a.dataUrl)) && (
          <button
            type="button"
            onClick={() => void handleRunHdScan()}
            disabled={hdScanning}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#064E3B] hover:bg-[#047857] text-white text-[11px] font-bold rounded-lg cursor-pointer disabled:opacity-60"
          >
            {hdScanning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F59E0B]" />
            ) : (
              <ScanSearch className="w-3.5 h-3.5 text-[#F59E0B]" />
            )}
            <span>
              {hdScanning
                ? getText(lang, 'በHD በማንበብ ላይ...', 'HD Scanning...')
                : getText(lang, 'በHD አንብብ እና አረጋግጥ', 'HD Scan & Verify')}
            </span>
          </button>
        )}
      </div>

      {hdNotice && (
        <div
          className={`px-3 py-2 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 ${
            hdNotice.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-[#064E3B]'
              : 'bg-amber-50 border border-amber-200 text-amber-800'
          }`}
        >
          {hdNotice.type === 'success' ? (
            <CheckCircle2 className="w-3.5 h-3.5 text-[#047857] shrink-0" />
          ) : (
            <AlertTriangle className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
          )}
          <span>{hdNotice.text}</span>
        </div>
      )}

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
            const isImg = isImageAttachment(att);
            const isPdf = isPdfAttachment(att);
            const ver = verifyReceiptAttachment({
              attachment: att,
              memberNameAm: receipt.memberNameAm,
              memberNameEn: receipt.memberNameEn,
              expectedPayeeName,
              expectedCbeAccount,
              expectedCoopAccount,
              existingReceipts: state?.paymentReceipts,
              excludeReceiptId: receipt.id,
            });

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
                      <span>
                        FT/Ref:{' '}
                        {att.referenceNumber || att.extractedTransactionId || '-'}
                      </span>
                      <span>
                        {att.extractedPaymentDate || att.paymentDate || '-'}
                      </span>
                      {typeof att.receiptTotalAmount === 'number' &&
                        att.receiptTotalAmount > 0 && (
                          <span className="font-semibold text-[#064E3B]">
                            {formatETB(att.receiptTotalAmount, lang)}
                          </span>
                        )}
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

                {/* Compact HD Verification Badges (FT, Payer, Paid To, Date) */}
                <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
                  <span
                    className={`px-2 py-0.5 rounded ${
                      ver.ftStatus === 'verified'
                        ? 'bg-emerald-100 text-[#064E3B]'
                        : ver.ftStatus === 'duplicate'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    FT:{' '}
                    {ver.ftStatus === 'verified'
                      ? '✓'
                      : ver.ftStatus === 'duplicate'
                      ? getText(lang, 'ተደጋጋሚ!', 'Dup!')
                      : getText(lang, 'የለም', 'Missing')}
                  </span>

                  <span
                    className={`px-2 py-0.5 rounded ${
                      ver.payerStatus === 'matched'
                        ? 'bg-emerald-100 text-[#064E3B]'
                        : ver.payerStatus === 'other_payer'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {getText(lang, 'ከፋይ', 'Payer')}:{' '}
                    {ver.payerStatus === 'matched'
                      ? '✓'
                      : ver.payerStatus === 'other_payer'
                      ? getText(lang, 'ሌላ ስም', 'Other')
                      : '-'}
                  </span>

                  <span
                    className={`px-2 py-0.5 rounded ${
                      ver.paidToStatus === 'matched'
                        ? 'bg-emerald-100 text-[#064E3B]'
                        : ver.paidToStatus === 'mismatch'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {getText(lang, 'ተከፋይ', 'Paid To')}:{' '}
                    {ver.paidToStatus === 'matched'
                      ? `✓ ${getText(lang, 'ዕድሩ', 'Edir')}`
                      : ver.paidToStatus === 'mismatch'
                      ? getText(lang, 'የተሳሳተ ደረሰኝ!', 'Wrong receipt!')
                      : '-'}
                  </span>

                  <span
                    className={`px-2 py-0.5 rounded ${
                      ver.dateStatus === 'valid'
                        ? 'bg-emerald-100 text-[#064E3B]'
                        : ver.dateStatus === 'invalid'
                        ? 'bg-red-100 text-red-700'
                        : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {getText(lang, 'ቀን', 'Date')}:{' '}
                    {ver.dateStatus === 'valid'
                      ? '✓'
                      : ver.dateStatus === 'invalid'
                      ? '!'
                      : '-'}
                  </span>
                </div>

                {(att.extractedPayerName ||
                  att.extractedPayeeName ||
                  att.extractedPayeeAccount) && (
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {att.extractedPayerName
                      ? `${getText(lang, 'ከፋይ፡', 'Payer:')} ${att.extractedPayerName}`
                      : ''}
                    {att.extractedPayerName &&
                    (att.extractedPayeeName || att.extractedPayeeAccount)
                      ? ' · '
                      : ''}
                    {(att.extractedPayeeName || att.extractedPayeeAccount) &&
                      `${getText(lang, 'ተከፋይ (Paid To)፡', 'Paid To:')} ${
                        att.extractedPayeeName || ''
                      }${
                        att.extractedPayeeAccount
                          ? ` (${att.extractedPayeeAccount})`
                          : ''
                      }`.trim()}
                  </p>
                )}

                {ver.overallStatus === 'error' && ver.issuesAm.length > 0 && (
                  <p className="text-[11px] font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                    {getText(
                      lang,
                      ver.issuesAm.join(' · '),
                      ver.issuesEn.join(' · ')
                    )}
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
                      className={`w-full object-contain ${
                        compact ? 'max-h-36' : 'max-h-56'
                      }`}
                    />
                  </button>
                )}

                {isPdf && (
                  <div className="flex items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 truncate">
                      <FileText className="w-4 h-4 text-[#D97706] shrink-0" />
                      <span className="truncate">
                        {att.fileName || 'Receipt.pdf'}
                      </span>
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
                  FT/Ref: {previewItem.referenceNumber || '-'} ·{' '}
                  {previewItem.extractedPaymentDate ||
                    previewItem.paymentDate ||
                    '-'}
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
              {isPdfAttachment(previewItem) ? (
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
