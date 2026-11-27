import React, { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import jsQR from 'jsqr';
import {
  AlertTriangle,
  BadgeCheck,
  Calendar,
  Camera,
  CheckCircle2,
  MapPin,
  Phone,
  Printer,
  QrCode,
  RotateCw,
  ShieldCheck,
  Upload,
  Users,
  XCircle,
} from 'lucide-react';
import { EdirState, Language, MemberRecord } from '../types';
import { COPY, ORG_NAME, ROLE_LABELS, getText } from '../i18n';
import { uploadFileToStorage } from '../services/edirStore';

interface DigitalIdCardProps {
  lang: Language;
  member: MemberRecord;
  allowPhotoUpload?: boolean;
  onUpdatePhoto?: (memberId: string, photoUrl: string) => void;
  titleAm?: string;
  titleEn?: string;
}

export const DigitalIdCard: React.FC<DigitalIdCardProps> = ({
  lang,
  member,
  allowPhotoUpload = true,
  onUpdatePhoto,
  titleAm,
  titleEn,
}) => {
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [showBack, setShowBack] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUpdatePhoto) return;
    setUploadingPhoto(true);
    try {
      const { url } = await uploadFileToStorage('avatars', file);
      if (url) {
        onUpdatePhoto(member.id, url);
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const initials = member.fullNameEn
    .split(' ')
    .filter(Boolean)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const statusColor =
    member.accessStatus === 'active'
      ? 'bg-emerald-500'
      : member.accessStatus === 'suspended'
      ? 'bg-red-500'
      : 'bg-amber-400';

  const statusTextClass =
    member.accessStatus === 'active'
      ? 'text-[#047857] bg-[#047857]/10 border-[#047857]/25'
      : member.accessStatus === 'suspended'
      ? 'text-red-700 bg-red-50 border-red-200'
      : 'text-[#D97706] bg-amber-50 border-amber-200';

  const statusLabel =
    member.accessStatus === 'active'
      ? COPY[lang].active
      : member.accessStatus === 'suspended'
      ? COPY[lang].suspended
      : COPY[lang].pending;

  const FrontCard = (
    <div className="relative max-w-[540px] w-full mx-auto rounded-2xl overflow-hidden border border-[#064E3B]/30 bg-gradient-to-br from-white via-emerald-50/20 to-amber-50/35 shadow-xl shadow-[#064E3B]/10 print-card">
      {/* Subtle geometric corner watermark */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -bottom-12 w-48 h-48 rounded-full bg-[radial-gradient(circle,rgba(6,78,59,0.06)_0%,transparent_70%)]"
      />

      {/* Top Executive Header */}
      <div className="bg-gradient-to-r from-[#064E3B] via-[#047857] to-[#064E3B] text-white px-5 py-3.5 border-b-[3px] border-[#F59E0B] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/assets/aistudio/logo_27d4fad1.png"
            alt="Edir Official Seal"
            className="w-12 h-12 rounded-full object-cover ring-2 ring-[#F59E0B] ring-offset-2 ring-offset-[#064E3B] shrink-0 bg-white shadow-sm"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0 leading-tight">
            <h3 className="text-xs sm:text-sm font-bold text-white leading-snug truncate">
              {ORG_NAME.am}
            </h3>
            <p className="text-[11px] text-[#FDE68A] font-semibold truncate">
              {ORG_NAME.en}
            </p>
            <p className="text-[10px] text-white/80 mt-0.5 flex items-center gap-1.5">
              <span>{getText(lang, ORG_NAME.addressAm, ORG_NAME.addressEn)}</span>
              <span aria-hidden="true">·</span>
              <span className="tracking-wider uppercase font-semibold text-[#F59E0B]">
                {getText(lang, 'ኦፊሴላዊ መታወቂያ', 'OFFICIAL MEMBER ID')}
              </span>
            </p>
          </div>
        </div>

        <div className="hidden sm:flex flex-col items-end shrink-0">
          <div className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-white/10 border border-[#F59E0B]/40 text-[#FDE68A] text-[10px] font-bold tracking-wide">
            <BadgeCheck className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>{getText(lang, 'የተረጋገጠ', 'VERIFIED')}</span>
          </div>
          <span className="text-[10px] font-mono text-white/75 mt-1 tabular-nums">
            {member.memberCode}
          </span>
        </div>
      </div>

      {/* Card Body */}
      <div className="relative p-5 flex flex-col sm:flex-row gap-4 sm:gap-5 items-center sm:items-stretch justify-between">
        {/* Portrait + Identity Details */}
        <div className="flex items-start gap-4 min-w-0 flex-1 w-full">
          {/* Portrait Frame */}
          <div className="relative shrink-0">
            {member.photoUrl ? (
              <img
                src={member.photoUrl}
                alt={member.fullNameEn}
                className="w-22 h-28 rounded-xl object-cover border-2 border-[#064E3B]/25 shadow-sm bg-white"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="w-22 h-28 rounded-xl bg-gradient-to-b from-[#064E3B] to-[#047857] border-2 border-[#F59E0B]/70 flex flex-col items-center justify-center text-white shadow-sm">
                <span className="text-xl font-bold tracking-wider">{initials}</span>
                <span className="text-[9px] text-[#FDE68A] font-mono mt-1">
                  {member.memberCode}
                </span>
              </div>
            )}
            <span
              title={statusLabel}
              className={`absolute -bottom-1 -right-1 w-4 h-4 rounded-full border-2 border-white shadow-xs ${statusColor}`}
            />
          </div>

          {/* Member Details */}
          <div className="min-w-0 flex-1 space-y-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono font-bold tracking-wider uppercase text-[#D97706]">
                  ID: {member.memberCode}
                </span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded border ${statusTextClass}`}
                >
                  {statusLabel}
                </span>
              </div>
              <p className="text-base sm:text-lg font-bold text-[#064E3B] leading-tight mt-0.5 truncate">
                {member.fullNameAm}
              </p>
              <p className="text-xs font-semibold text-slate-600 truncate">
                {member.fullNameEn}
              </p>
            </div>

            <div className="border-l-2 border-[#D97706] pl-2.5 py-0.5">
              <p className="text-[11px] font-bold text-slate-800">
                {ROLE_LABELS[member.role].am}
              </p>
              <p className="text-[10px] font-medium text-slate-500">
                {ROLE_LABELS[member.role].en}
              </p>
            </div>

            <div className="grid grid-cols-1 gap-1 pt-0.5 text-[11px] text-slate-700">
              <div className="flex items-center gap-1.5 min-w-0">
                <MapPin className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                <span className="truncate font-medium">
                  {getText(lang, member.residenceCityAm, member.residenceCityEn)}
                  {member.kebele && member.kebele !== 'N/A'
                    ? ` · ${member.kebele}`
                    : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <Phone className="w-3.5 h-3.5 text-[#047857] shrink-0" />
                <span className="font-mono tabular-nums truncate">
                  {member.phone || '—'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Framed QR Security Panel */}
        <div className="flex flex-col items-center justify-center p-2.5 bg-white border border-[#064E3B]/20 rounded-xl shadow-xs shrink-0">
          <div className="p-1 rounded-lg bg-white">
            <QRCodeSVG
              value={member.qrToken}
              size={98}
              level="M"
              fgColor="#064E3B"
            />
          </div>
          <span className="text-[9px] font-mono font-bold tracking-widest text-[#064E3B] mt-1">
            {getText(lang, 'QR ማረጋገጫ', 'SCAN TO VERIFY')}
          </span>
          <span className="text-[10px] font-mono text-slate-500 tabular-nums">
            {member.memberCode}
          </span>
        </div>
      </div>

      {/* Bottom Security Metadata Bar */}
      <div className="bg-[#064E3B]/[0.04] border-t border-[#D97706]/30 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
        <span className="inline-flex items-center gap-1.5">
          <Calendar className="w-3.5 h-3.5 text-[#047857]" />
          <span>{getText(lang, 'አባል የሆኑበት፡', 'Joined:')}</span>
          <strong className="font-mono tabular-nums text-[#064E3B]">
            {member.joinedDate}
          </strong>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-[#D97706]" />
          <span>{getText(lang, 'ቤተሰብ፡', 'Family:')}</span>
          <strong className="font-mono tabular-nums text-[#064E3B]">
            {member.familyMembers.length}
          </strong>
        </span>
        <span className="font-semibold text-[#064E3B]">
          {member.residenceZone === 'outside'
            ? getText(lang, 'ከአካል ስብሰባ ነፃ', 'Physical Mtg Exempt')
            : getText(lang, 'አለታ ወንዶ ነዋሪ', 'Aleta Wondo Resident')}
        </span>
      </div>
    </div>
  );

  const BackCard = (
    <div className="relative max-w-[540px] w-full mx-auto rounded-2xl overflow-hidden border border-[#064E3B]/30 bg-gradient-to-br from-white via-slate-50 to-emerald-50/25 shadow-xl shadow-[#064E3B]/10 print-card">
      {/* Top Magnetic / Security Band */}
      <div className="bg-[#064E3B] px-5 py-2.5 border-b-2 border-[#F59E0B] flex items-center justify-between text-white">
        <span className="text-[11px] font-bold tracking-wide">
          {ORG_NAME.am}
        </span>
        <span className="text-[10px] font-mono text-[#FDE68A]">
          {member.memberCode}
        </span>
      </div>

      <div className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-[#047857] shrink-0 mt-0.5" />
          <div className="space-y-1 text-xs text-slate-700 leading-relaxed">
            <p className="font-bold text-[#064E3B]">
              {getText(
                lang,
                'የአባልነት መታወቂያ ማረጋገጫ እና አጠቃቀም መመሪያ',
                'Official Membership Verification & Usage Notice'
              )}
            </p>
            <p className="text-[11px] text-slate-600">
              {getText(
                lang,
                'ይህ ዲጂታል መታወቂያ የ«የአለታ ወንዶ ወጣቶች በሁሉ ቦታ መረዳጃ ዕድር» ህጋዊ አባል መሆንዎን ያረጋግጣል። ለስብሰባ QR ቆጠራ፣ ለመረዳጃ ጥያቄ እና ለንብረት አገልግሎት ያገለግላል።',
                'This official digital ID certifies active membership in Aleta Wondo Youth Mutual Aid Edir for assembly QR check-in, mutual aid verification, and Edir services.'
              )}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-white border border-slate-200 text-[11px]">
          <div>
            <p className="text-slate-500">
              {getText(lang, 'ዋና ሰብሳቢ (አጽዳቂ)', 'Authorized by Chairman')}
            </p>
            <p className="font-bold text-[#064E3B] mt-0.5">
              አሚን ነጋሽ (Amin Negash)
            </p>
          </div>
          <div>
            <p className="text-slate-500">
              {getText(lang, 'ፀሀፊ (መዝጋቢ)', 'Recorded by Secretary')}
            </p>
            <p className="font-bold text-[#064E3B] mt-0.5">
              ዜናዬ ተሰማ (Zenaye Tesema)
            </p>
          </div>
          <div>
            <p className="text-slate-500">
              {getText(lang, 'የባንክ ሂሳብ (CBE / Coop)', 'Official Bank Accounts')}
            </p>
            <p className="font-mono font-bold text-slate-800 mt-0.5">
              CBE: 1000772333898 · Coop: 1062700129895
            </p>
          </div>
          <div>
            <p className="text-slate-500">
              {getText(lang, 'አድራሻ', 'Headquarters')}
            </p>
            <p className="font-bold text-slate-800 mt-0.5">
              {ORG_NAME.addressAm} ({ORG_NAME.addressEn})
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-1 border-t border-slate-200 text-[10px] font-mono text-slate-500">
          <span className="truncate">TOKEN: {member.qrToken}</span>
          <span className="text-[#047857] font-bold shrink-0">
            {ORG_NAME.en}
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 shadow-xs print-card">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 mb-6 border-b border-slate-100 no-print">
        <div>
          <h2 className="text-base font-bold text-[#064E3B]">
            {getText(
              lang,
              titleAm || 'ዲጂታል የአባልነት መታወቂያ ካርድ',
              titleEn || 'Digital Member ID Card'
            )}
          </h2>
          <p className="text-xs text-slate-600 mt-0.5">
            {getText(
              lang,
              'ለስብሰባ ቆጠራ እና ለዕድር አገልግሎቶች የሚያገለግል ኦፊሴላዊ መታወቂያ',
              'Official scannable ID for general assemblies and Edir services'
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowBack((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#064E3B] bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 border border-[#D97706]/30 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <RotateCw className="w-3.5 h-3.5 text-[#D97706]" />
            <span>
              {showBack
                ? getText(lang, 'የፊት ገጽ እይ', 'View Front')
                : getText(lang, 'የጀርባ ገጽ እይ', 'View Back')}
            </span>
          </button>

          {allowPhotoUpload && onUpdatePhoto && (
            <>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                onChange={handlePhotoUpload}
                className="sr-only"
              />
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#064E3B] bg-[#064E3B]/10 hover:bg-[#064E3B]/15 rounded-lg cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {uploadingPhoto
                    ? getText(lang, 'በመጫን ላይ...', 'Uploading...')
                    : getText(lang, 'ፎቶ ቀይር', 'Change Photo')}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#064E3B] hover:bg-[#047857] rounded-lg cursor-pointer whitespace-nowrap shadow-xs"
          >
            <Printer className="w-3.5 h-3.5 text-[#F59E0B]" />
            <span>{getText(lang, 'መታወቂያ አትም / PDF', 'Print / Save PDF')}</span>
          </button>
        </div>
      </div>

      {/* Screen: interactive Front/Back flip; Print: prints Front & Back stacked */}
      <div className="no-print">
        {showBack ? BackCard : FrontCard}
      </div>
      <div className="hidden print-only space-y-6">
        {FrontCard}
        {BackCard}
      </div>
    </section>
  );
};

interface QrAttendanceScannerProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  onScanAttendance: (
    scannedValue: string
  ) => { ok: boolean; messageAm: string; messageEn: string };
}

export const QrAttendanceScanner: React.FC<QrAttendanceScannerProps> = ({
  lang,
  currentUser,
  state,
  onScanAttendance,
}) => {
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [scanResult, setScanResult] = useState<{
    ok: boolean;
    messageAm: string;
    messageEn: string;
  } | null>(null);
  const [manualCode, setManualCode] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const activeMeeting = state.meetings.find((m) => m.status === 'active');

  const stopCamera = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  const startCamera = async () => {
    setCameraError('');
    setScanResult(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        getText(
          lang,
          'ካሜራ በዚህ አሳሽ ውስጥ አይገኝም። እባክዎ የQR ምስል ይጫኑ ወይም ኮዱን በእጅ ያስገቡ።',
          'Camera is unavailable in this browser. Please upload a QR image or enter the QR code manually.'
        )
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          scanFrame();
        }
      });
    } catch {
      setCameraError(
        getText(
          lang,
          'የካሜራ ፈቃድ አልተሰጠም። የQR ምስል በመጫን ወይም ኮድ በማስገባት መፈተሽ ይችላሉ።',
          'Camera permission denied. You can upload a QR image or enter a QR code manually below.'
        )
      );
    }
  };

  const scanFrame = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !streamRef.current) return;

    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imageData.data, imageData.width, imageData.height);
        if (decoded?.data) {
          const res = onScanAttendance(decoded.data);
          setScanResult(res);
          stopCamera();
          return;
        }
      }
    }
    rafRef.current = requestAnimationFrame(scanFrame);
  };

  const handleQrImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(data.data, data.width, data.height);
        if (decoded?.data) {
          setScanResult(onScanAttendance(decoded.data));
        } else {
          setScanResult({
            ok: false,
            messageAm: 'በምስሉ ውስጥ ትክክለኛ የQR ኮድ አልተገኘም።',
            messageEn: 'No valid QR code detected in the uploaded image.',
          });
        }
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 no-print">
      <div className="flex items-center gap-2.5 pb-4 mb-4 border-b border-slate-100">
        <QrCode className="w-5 h-5 text-[#064E3B]" />
        <div>
          <h2 className="text-base font-bold text-[#064E3B]">
            {getText(lang, 'የQR ስብሰባ መመዝገቢያ ስካነር', 'QR Attendance Scanner')}
          </h2>
          <p className="text-xs text-slate-600">
            {getText(
              lang,
              'የስብሰባውን QR ወይም የአባል መታወቂያ QR ስካን ያድርጉ',
              'Scan active meeting QR or a member Digital ID QR'
            )}
          </p>
        </div>
      </div>

      {activeMeeting ? (
        <div className="p-3.5 rounded-lg bg-[#047857]/10 border border-[#047857]/30 mb-4">
          <p className="text-xs font-bold text-[#064E3B]">
            {getText(lang, 'ንቁ ስብሰባ፡ ', 'Active Meeting: ')}
            {getText(lang, activeMeeting.titleAm, activeMeeting.titleEn)}
          </p>
          <p className="text-xs text-[#047857] mt-1 font-mono tabular-nums">
            {activeMeeting.date} · {activeMeeting.time}
          </p>
        </div>
      ) : (
        <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 mb-4 text-xs text-slate-600 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
          <span>
            {getText(
              lang,
              'በአሁኑ ጊዜ የተከፈተ ስብሰባ የለም። አመራሩ ስብሰባ ሲጀምር ስካን ማድረግ ይቻላል።',
              'No active meeting session right now. Scanning unlocks once management initiates a meeting.'
            )}
          </span>
        </div>
      )}

      {cameraActive ? (
        <div className="space-y-3 mb-4">
          <div className="relative rounded-lg overflow-hidden border border-slate-300 bg-black aspect-video">
            <video
              ref={videoRef}
              className="w-full h-full object-cover"
              playsInline
              muted
            />
            <canvas ref={canvasRef} className="hidden" />
          </div>
          <button
            type="button"
            onClick={stopCamera}
            className="w-full py-2 px-4 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
          >
            {getText(lang, 'ካሜራ አቁም', 'Stop Camera')}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2.5 mb-4">
          <button
            type="button"
            onClick={startCamera}
            className="flex-1 inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Camera className="w-4 h-4" />
            <span>{getText(lang, 'ካሜራ ክፈት እና ስካን አድርግ', 'Open Camera & Scan')}</span>
          </button>
          <label className="inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap">
            <Upload className="w-4 h-4" />
            <span>{getText(lang, 'የQR ምስል ጫን', 'Scan QR Image')}</span>
            <input
              type="file"
              accept="image/*"
              onChange={handleQrImageUpload}
              className="hidden"
            />
          </label>
        </div>
      )}

      {cameraError && (
        <div className="p-3 mb-4 text-xs text-amber-900 bg-[#F59E0B]/15 border border-[#D97706]/30 rounded-lg">
          {cameraError}
        </div>
      )}

      <div className="pt-4 border-t border-slate-100 space-y-3">
        <label className="block text-xs font-semibold text-slate-700">
          {getText(
            lang,
            'ወይም የQR ኮድ / የአባል መለያ በእጅ ያስገቡ',
            'Or enter QR token / Member ID manually'
          )}
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder={
              activeMeeting ? activeMeeting.qrCodeValue : currentUser.qrToken
            }
            className="flex-1 px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg focus:outline-none focus:border-[#064E3B]"
          />
          <button
            type="button"
            onClick={() => {
              const val =
                manualCode.trim() ||
                (activeMeeting ? activeMeeting.qrCodeValue : currentUser.qrToken);
              setScanResult(onScanAttendance(val));
            }}
            className="px-3.5 py-2 text-xs font-semibold bg-[#D97706] hover:bg-[#F59E0B] text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {getText(lang, 'አረጋግጥ', 'Verify')}
          </button>
        </div>
        {activeMeeting && (
          <button
            type="button"
            onClick={() => setScanResult(onScanAttendance(activeMeeting.qrCodeValue))}
            className="w-full py-2 px-3 text-xs font-semibold text-[#064E3B] bg-[#064E3B]/10 hover:bg-[#064E3B]/15 border border-[#064E3B]/20 rounded-lg cursor-pointer"
          >
            {getText(
              lang,
              `በቀጥታ "${activeMeeting.titleAm}" ላይ ተመዝገብ`,
              `Quick Check-In for "${activeMeeting.titleEn}"`
            )}
          </button>
        )}
      </div>

      {scanResult && (
        <div
          className={`mt-4 p-3 rounded-lg border text-xs flex items-start gap-2 ${
            scanResult.ok
              ? 'bg-[#047857]/10 border-[#047857]/30 text-[#064E3B]'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {scanResult.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#047857]" />
          ) : (
            <XCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          )}
          <span>
            {getText(lang, scanResult.messageAm, scanResult.messageEn)}
          </span>
        </div>
      )}
    </section>
  );
};

interface DigitalIdAndScannerProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  onUpdatePhoto: (memberId: string, photoUrl: string) => void;
  onScanAttendance: (
    scannedValue: string
  ) => { ok: boolean; messageAm: string; messageEn: string };
}

export const DigitalIdAndScanner: React.FC<DigitalIdAndScannerProps> = ({
  lang,
  currentUser,
  state,
  onUpdatePhoto,
  onScanAttendance,
}) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7">
        <DigitalIdCard
          lang={lang}
          member={currentUser}
          allowPhotoUpload
          onUpdatePhoto={onUpdatePhoto}
        />
      </div>
      <div className="lg:col-span-5">
        <QrAttendanceScanner
          lang={lang}
          currentUser={currentUser}
          state={state}
          onScanAttendance={onScanAttendance}
        />
      </div>
    </div>
  );
};
