import React, { useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  EyeOff,
  FilePlus2,
  Lock,
  Megaphone,
  Plus,
  Search,
  Trash2,
  Unlock,
  Upload,
  Vote,
} from 'lucide-react';
import {
  Announcement,
  DocumentArchiveItem,
  EdirPoll,
  EdirState,
  Language,
  MemberRecord,
} from '../types';
import { COPY, ROLE_LABELS, getText } from '../i18n';
import { formatWhatsAppSmsMessage } from '../utils/exportUtils';
import { uploadFileToStorage } from '../services/edirStore';

type PrTab = 'broadcast' | 'bylaws' | 'voting';

interface PrModuleProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  onPublishAnnouncement: (ann: Omit<Announcement, 'id' | 'createdAt'>) => void;
  onUploadDocument: (
    docItem: Omit<DocumentArchiveItem, 'id' | 'uploadedAt'>
  ) => void;
  onCreatePoll: (
    poll: Omit<EdirPoll, 'id' | 'createdAt' | 'status'>
  ) => void;
  onTogglePollStatus: (pollId: string, nextStatus: EdirPoll['status']) => void;
}

export const PrModule: React.FC<PrModuleProps> = ({
  lang,
  currentUser,
  state,
  onPublishAnnouncement,
  onUploadDocument,
  onCreatePoll,
  onTogglePollStatus,
}) => {
  const [tab, setTab] = useState<PrTab>('broadcast');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');

  // Broadcast form (Meeting Call excluded — Chairman only!)
  const [annCategory, setAnnCategory] = useState<'general' | 'bereavement' | 'celebration'>(
    'general'
  );
  const [annPriority, setAnnPriority] =
    useState<Announcement['priority']>('normal');
  const [annTitleAm, setAnnTitleAm] = useState('');
  const [annTitleEn, setAnnTitleEn] = useState('');
  const [annBodyAm, setAnnBodyAm] = useState('');
  const [annBodyEn, setAnnBodyEn] = useState('');
  const [showAnnList, setShowAnnList] = useState(false);

  // Documents form: መተዳደሪያ ደንብ (bylaws), ቃለ ጉባኤ (minutes), ውስጠ ደንብ (policy)
  const [docType, setDocType] = useState<'bylaws' | 'minutes' | 'policy'>('bylaws');
  const [docYear, setDocYear] = useState('2026');
  const [docTitleAm, setDocTitleAm] = useState('');
  const [docTitleEn, setDocTitleEn] = useState('');
  const [docPreviewText, setDocPreviewText] = useState('');
  const docInputRef = useRef<HTMLInputElement>(null);
  const [docFileName, setDocFileName] = useState('');
  const [docFileSizeLabel, setDocFileSizeLabel] = useState('');
  const [docFileDataUrl, setDocFileDataUrl] = useState('');
  const [uploadingDoc, setUploadingDoc] = useState(false);
  const [docSearch, setDocSearch] = useState('');
  const [docTypeFilter, setDocTypeFilter] = useState<'all' | 'bylaws' | 'minutes' | 'policy'>('all');
  const [showBylawsList, setShowBylawsList] = useState(false);
  const [activeDoc, setActiveDoc] = useState<DocumentArchiveItem | null>(null);

  // Voting / Polls form (Decisions & Elections)
  const [pollType, setPollType] = useState<'decision' | 'election'>('decision');
  const [pollTitleAm, setPollTitleAm] = useState('');
  const [pollTitleEn, setPollTitleEn] = useState('');
  const [pollDescAm, setPollDescAm] = useState('');
  const [pollDescEn, setPollDescEn] = useState('');
  const [pollClosesAt, setPollClosesAt] = useState('2026-12-31');
  const [pollOptionsDraft, setPollOptionsDraft] = useState<
    { labelAm: string; labelEn: string }[]
  >([
    { labelAm: '', labelEn: '' },
    { labelAm: '', labelEn: '' },
  ]);

  const prDocs = state.documents.filter(
    (d) => d.docType === 'bylaws' || d.docType === 'minutes' || d.docType === 'policy'
  );
  const filteredPrDocs = prDocs.filter((d) => {
    const matchesType = docTypeFilter === 'all' || d.docType === docTypeFilter;
    const q = docSearch.trim().toLowerCase();
    if (!q) return matchesType;
    return (
      matchesType &&
      (d.titleAm.toLowerCase().includes(q) ||
        d.titleEn.toLowerCase().includes(q) ||
        d.fileName.toLowerCase().includes(q))
    );
  });

  const getDocTypeLabel = (type: DocumentArchiveItem['docType']) => {
    if (type === 'bylaws') return getText(lang, 'መተዳደሪያ ደንብ', 'Edir Bylaws');
    if (type === 'minutes') return getText(lang, 'ቃለ ጉባኤ', 'Meeting Minutes');
    if (type === 'policy') return getText(lang, 'ውስጠ ደንብ', 'Internal Rules');
    return type;
  };

  const copyText = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDocFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingDoc(true);
    setDocFileName(file.name);
    setDocFileSizeLabel(`${Math.max(1, Math.round(file.size / 1024))} KB`);
    setDocFileDataUrl('');
    setFeedback('');
    try {
      const up = await uploadFileToStorage('archives', file);
      setDocFileDataUrl(up.url);
    } catch {
      setDocFileName('');
      setDocFileSizeLabel('');
      setFeedback(
        getText(
          lang,
          'ፋይሉን መጫን አልተቻለም፤ እባክዎ እንደገና ይሞክሩ።',
          'Failed to attach file. Please try again.'
        )
      );
    } finally {
      setUploadingDoc(false);
    }
  };

  const downloadDoc = (docItem: DocumentArchiveItem) => {
    if (docItem.fileDataUrl) {
      const a = document.createElement('a');
      a.href = docItem.fileDataUrl;
      a.download = docItem.fileName;
      a.click();
      return;
    }
    const blob = new Blob([docItem.textPreview || docItem.titleEn], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = docItem.fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalVotesAll = state.polls.reduce(
    (sum, p) => sum + p.options.reduce((s, o) => s + o.voterIds.length, 0),
    0
  );

  const buttons: { id: PrTab; label: string; icon: React.ReactNode }[] = [
    {
      id: 'broadcast',
      label: getText(lang, 'መልዕክት እና ማስታወቂያ', 'Announcements'),
      icon: <Megaphone className="w-4 h-4" />,
    },
    {
      id: 'bylaws',
      label: getText(
        lang,
        'መተዳደሪያ ደንብ፣ ቃለ ጉባኤ እና ውስጠ ደንብ',
        'Bylaws, Minutes & Rules'
      ),
      icon: <BookOpen className="w-4 h-4" />,
    },
    {
      id: 'voting',
      label: getText(
        lang,
        'የአባላት ድምጽ መስጫ እና ምርጫ',
        'Decisions & Elections Vote'
      ),
      icon: <Vote className="w-4 h-4" />,
    },
  ];

  return (
    <div className="space-y-6">
      {/* 3 PR Action Buttons */}
      <nav
        aria-label="PR Actions"
        className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5"
      >
        {buttons.map((btn) => {
          const active = tab === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => {
                setTab(btn.id);
                setFeedback('');
              }}
              className={`inline-flex items-center justify-center gap-2 px-4 py-3 text-xs sm:text-sm font-bold rounded-lg transition-colors cursor-pointer ${
                active
                  ? 'bg-[#064E3B] text-white'
                  : 'bg-white text-[#064E3B] border border-slate-200 hover:bg-slate-50'
              }`}
            >
              <span className={active ? 'text-[#F59E0B]' : 'text-[#047857]'}>
                {btn.icon}
              </span>
              <span className="truncate">{btn.label}</span>
            </button>
          );
        })}
      </nav>

      {feedback && (
        <div className="p-3.5 bg-[#047857]/10 border border-[#047857]/30 rounded-lg text-xs font-semibold text-[#064E3B]">
          {feedback}
        </div>
      )}

      {/* 1. BROADCAST ANNOUNCEMENTS & BEREAVEMENT/EVENT NOTICES */}
      {tab === 'broadcast' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'የተላለፉ ማስታወቂያዎች', 'Published Announcements')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                {state.announcements.length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ንቁ የሀዘን/ድጋፍ ጥሪዎች', 'Active Emergency Notices')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                {state.emergencies.filter((e) => e.status !== 'resolved').length}
              </p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-bold text-[#064E3B] pb-3 border-b border-slate-100">
              {getText(
                lang,
                'የማህበረሰብ ማስታወቂያ እና የሀዘን/የደስታ መልዕክት ማተሚያ',
                'Broadcast Community Announcement'
              )}
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!annTitleAm.trim() && !annTitleEn.trim()) return;
                onPublishAnnouncement({
                  category: annCategory,
                  priority: annPriority,
                  titleAm: annTitleAm.trim() || annTitleEn.trim(),
                  titleEn: annTitleEn.trim() || annTitleAm.trim(),
                  bodyAm: annBodyAm.trim(),
                  bodyEn: annBodyEn.trim() || annBodyAm.trim(),
                  authorName: currentUser.fullNameEn,
                  authorRole: currentUser.role,
                });
                setAnnTitleAm('');
                setAnnTitleEn('');
                setAnnBodyAm('');
                setAnnBodyEn('');
                setFeedback(
                  getText(
                    lang,
                    'ማስታወቂያው ለአባላት በሙሉ ተላልፏል።',
                    'Announcement published to members.'
                  )
                );
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={annCategory}
                  onChange={(e) =>
                    setAnnCategory(
                      e.target.value as 'general' | 'bereavement' | 'celebration'
                    )
                  }
                  className="px-3 py-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="general">{getText(lang, 'መደበኛ ማስታወቂያ', 'General Notice')}</option>
                  <option value="bereavement">{getText(lang, 'የሀዘን መልዕክት', 'Bereavement Alert')}</option>
                  <option value="celebration">{getText(lang, 'የደስታ / ሰርግ', 'Celebration / Event')}</option>
                </select>
                <select
                  value={annPriority}
                  onChange={(e) =>
                    setAnnPriority(e.target.value as Announcement['priority'])
                  }
                  className="px-3 py-2.5 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="normal">{getText(lang, 'መደበኛ', 'Normal')}</option>
                  <option value="urgent">{getText(lang, 'አስቸኳይ (Urgent)', 'Urgent')}</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder={getText(lang, 'ርዕስ (አማርኛ)', 'Headline (Amharic)')}
                  value={annTitleAm}
                  onChange={(e) => setAnnTitleAm(e.target.value)}
                  className="px-3 py-2.5 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder={getText(lang, 'ርዕስ (English)', 'Headline (English)')}
                  value={annTitleEn}
                  onChange={(e) => setAnnTitleEn(e.target.value)}
                  className="px-3 py-2.5 text-xs border border-slate-200 rounded-lg"
                />
              </div>
              <textarea
                rows={3}
                required
                placeholder={getText(lang, 'መልዕክት (አማርኛ)...', 'Message body (Amharic)...')}
                value={annBodyAm}
                onChange={(e) => setAnnBodyAm(e.target.value)}
                className="w-full px-3 py-2.5 text-xs border border-slate-200 rounded-lg"
              />
              <textarea
                rows={2}
                placeholder={getText(lang, 'መልዕክት (English)...', 'Message body (English)...')}
                value={annBodyEn}
                onChange={(e) => setAnnBodyEn(e.target.value)}
                className="w-full px-3 py-2.5 text-xs border border-slate-200 rounded-lg"
              />
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    {getText(lang, 'ማስታወቂያ አሰራጭ', 'Publish Announcement')}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(
                        'pr-wa',
                        formatWhatsAppSmsMessage('bereavement', lang, {
                          bereavementDetail:
                            annBodyAm || annBodyEn || 'Edir Community Notice',
                        })
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2.5 bg-[#F59E0B]/15 hover:bg-[#F59E0B]/25 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-[#D97706]" />
                    <span>
                      {copiedId === 'pr-wa'
                        ? COPY[lang].copied
                        : getText(lang, 'WhatsApp / SMS ቅዳ', 'Format for WhatsApp/SMS')}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowAnnList((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                >
                  {showAnnList ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {showAnnList
                      ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                      : getText(lang, 'የተላኩ ማስታወቂያዎችን አሳይ', 'View Announcements')}
                  </span>
                </button>
              </div>
            </form>
          </section>

          {showAnnList && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 divide-y divide-slate-100">
              {state.announcements.map((ann) => (
                <article key={ann.id} className="py-3 first:pt-0 last:pb-0">
                  <p className="text-xs text-slate-500 font-mono">
                    {ann.createdAt} · {ann.authorName}
                  </p>
                  <h4 className="text-sm font-bold text-[#064E3B] mt-0.5">
                    {getText(lang, ann.titleAm, ann.titleEn)}
                  </h4>
                  <p className="text-xs text-slate-600 mt-1">
                    {getText(lang, ann.bodyAm, ann.bodyEn)}
                  </p>
                </article>
              ))}
            </section>
          )}
        </div>
      )}

      {/* 2. MANAGE BYLAWS, MINUTES & INTERNAL RULES */}
      {tab === 'bylaws' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'መተዳደሪያ ደንቦች', 'Edir Bylaws')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                {prDocs.filter((d) => d.docType === 'bylaws').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ቃለ ጉባኤዎች', 'Meeting Minutes')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#047857]">
                {prDocs.filter((d) => d.docType === 'minutes').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ውስጠ ደንቦች', 'Internal Rules')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                {prDocs.filter((d) => d.docType === 'policy').length}
              </p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <FilePlus2 className="w-5 h-5 text-[#064E3B]" />
              <h2 className="text-base font-bold text-[#064E3B]">
                {getText(
                  lang,
                  'መተዳደሪያ ደንብ፣ ቃለ ጉባኤ እና ውስጠ ደንብ ማያያዣ',
                  'Attach & Publish Bylaws, Minutes & Internal Rules'
                )}
              </h2>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if ((!docTitleAm.trim() && !docTitleEn.trim()) || uploadingDoc) return;
                onUploadDocument({
                  titleAm: docTitleAm.trim() || docTitleEn.trim(),
                  titleEn: docTitleEn.trim() || docTitleAm.trim(),
                  docType,
                  year: docYear,
                  fileName: docFileName || `${docType}_${docYear}.txt`,
                  fileSizeLabel: docFileSizeLabel || '14 KB',
                  fileDataUrl: docFileDataUrl || undefined,
                  textPreview: docPreviewText.trim() || undefined,
                  uploadedBy: `${currentUser.fullNameEn} (${ROLE_LABELS[currentUser.role].en})`,
                });
                setDocTitleAm('');
                setDocTitleEn('');
                setDocFileName('');
                setDocFileSizeLabel('');
                setDocFileDataUrl('');
                setDocPreviewText('');
                setFeedback(
                  getText(
                    lang,
                    'ሰነዱ (ደንብ / ቃለ ጉባኤ / ውስጠ ደንብ) በተሳካ ሁኔታ ተያይዞ ተቀምጧል።',
                    'Document attached and published for members.'
                  )
                );
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {getText(lang, 'የሰነድ አይነት', 'Document Category')}
                </label>
                <select
                  value={docType}
                  onChange={(e) =>
                    setDocType(e.target.value as 'bylaws' | 'minutes' | 'policy')
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="bylaws">{getText(lang, 'መተዳደሪያ ደንብ', 'Edir Bylaws')}</option>
                  <option value="minutes">{getText(lang, 'ቃለ ጉባኤ', 'Meeting Minutes')}</option>
                  <option value="policy">{getText(lang, 'ውስጠ ደንብ', 'Internal Rules')}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  {getText(lang, 'ዓ.ም / Year', 'Year')}
                </label>
                <input
                  type="text"
                  value={docYear}
                  onChange={(e) => setDocYear(e.target.value)}
                  placeholder="2026"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <input
                type="text"
                placeholder={getText(lang, 'ርዕስ (አማርኛ) *', 'Title (Amharic) *')}
                value={docTitleAm}
                onChange={(e) => setDocTitleAm(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <input
                type="text"
                placeholder={getText(lang, 'ርዕስ (English)', 'Title (English)')}
                value={docTitleEn}
                onChange={(e) => setDocTitleEn(e.target.value)}
                className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <textarea
                rows={2}
                placeholder={getText(
                  lang,
                  'የሰነዱ አጭር ማብራሪያ ወይም ዋና ዋና ነጥቦች...',
                  'Document summary, articles, or resolutions...'
                )}
                value={docPreviewText}
                onChange={(e) => setDocPreviewText(e.target.value)}
                className="sm:col-span-2 px-3 py-2 text-xs border border-slate-200 rounded-lg"
              />
              <div>
                <input
                  ref={docInputRef}
                  type="file"
                  accept=".pdf,.doc,.docx,.txt,image/*"
                  onChange={handleDocFileChange}
                  className="sr-only"
                />
                <button
                  type="button"
                  onClick={() => docInputRef.current?.click()}
                  className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors ${
                    docFileName
                      ? 'bg-[#047857]/10 border-[#047857] text-[#064E3B]'
                      : 'bg-slate-50 hover:bg-slate-100 border-dashed border-[#D97706] text-[#064E3B]'
                  }`}
                >
                  {docFileDataUrl ? (
                    <CheckCircle2 className="w-4 h-4 text-[#047857] shrink-0" />
                  ) : (
                    <Upload className="w-4 h-4 text-[#047857] shrink-0" />
                  )}
                  <span className="truncate">
                    {uploadingDoc
                      ? getText(lang, 'በመጫን ላይ...', 'Attaching file...')
                      : docFileName
                      ? docFileName
                      : getText(lang, 'ፋይል አታች አድርግ (PDF/Doc/Image)', 'Attach File (PDF/Doc/Img)')}
                  </span>
                </button>
              </div>
              <button
                type="submit"
                disabled={uploadingDoc}
                className="px-4 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer disabled:opacity-50"
              >
                {getText(lang, 'ሰነድ አስቀምጥ', 'Publish Document')}
              </button>
            </form>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative flex-1 min-w-[200px] max-w-xs">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    placeholder={getText(lang, 'ሰነድ ይፈልጉ...', 'Search documents...')}
                    className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {(['all', 'bylaws', 'minutes', 'policy'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setDocTypeFilter(t)}
                      className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg cursor-pointer ${
                        docTypeFilter === t
                          ? 'bg-[#064E3B] text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {t === 'all' ? getText(lang, 'ሁሉም', 'All') : getDocTypeLabel(t)}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBylawsList((v) => !v)}
                className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-200 hover:bg-slate-50 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer shrink-0"
              >
                {showBylawsList ? (
                  <EyeOff className="w-3.5 h-3.5" />
                ) : (
                  <Eye className="w-3.5 h-3.5" />
                )}
                <span>
                  {showBylawsList
                    ? getText(lang, 'ዝርዝር ደብቅ', 'Hide List')
                    : getText(lang, 'የሰነዶች ዝርዝር አሳይ', 'View Documents')}
                </span>
              </button>
            </div>

            {(showBylawsList || docSearch.trim().length > 0 || docTypeFilter !== 'all') && (
              <div className="divide-y divide-slate-100 pt-2">
                {filteredPrDocs.length === 0 ? (
                  <p className="py-4 text-xs text-slate-500">{COPY[lang].noRecords}</p>
                ) : (
                  filteredPrDocs.map((d) => (
                    <div
                      key={d.id}
                      className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 text-[10px] font-bold bg-[#064E3B]/10 text-[#064E3B] rounded">
                            {getDocTypeLabel(d.docType)}
                          </span>
                          <p className="text-sm font-bold text-slate-900">
                            {getText(lang, d.titleAm, d.titleEn)}
                          </p>
                        </div>
                        <p className="text-xs text-slate-500 font-mono mt-0.5">
                          {d.year} · {d.fileName} · {d.fileSizeLabel}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveDoc(d)}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-[#064E3B] text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          {getText(lang, 'ክፈት', 'Open')}
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadDoc(d)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#064E3B] text-white text-xs font-semibold rounded-lg cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>{getText(lang, 'አውርድ', 'Download')}</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeDoc && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-bold text-[#064E3B]">
                    {getText(lang, activeDoc.titleAm, activeDoc.titleEn)}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveDoc(null)}
                    className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
                  >
                    {getText(lang, 'ዝጋ', 'Close')}
                  </button>
                </div>
                <p className="text-xs text-slate-700 whitespace-pre-line">
                  {activeDoc.textPreview ||
                    getText(lang, 'ፋይሉ ለማውረድ ዝግጁ ነው።', 'Document ready for download.')}
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {/* 3. MEMBER VOTING & ELECTIONS MANAGEMENT */}
      {tab === 'voting' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ንቁ የድምጽ መስጫ እና ምርጫዎች', 'Active Open Polls & Elections')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#064E3B]">
                {state.polls.filter((p) => p.status === 'open').length}
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">
                {getText(lang, 'ጠቅላላ የተሰጡ የአባላት ድምጾች', 'Total Member Votes Cast')}
              </p>
              <p className="mt-1.5 text-3xl font-bold font-mono tabular-nums text-[#D97706]">
                {totalVotesAll}
              </p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-100">
              <Vote className="w-5 h-5 text-[#064E3B]" />
              <h2 className="text-base font-bold text-[#064E3B]">
                {getText(
                  lang,
                  'አዲስ የውሳኔ ወይም የምርጫ ድምጽ መስጫ መፍጠሪያ',
                  'Create Decision Poll or Member Election'
                )}
              </h2>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const validOptions = pollOptionsDraft.filter(
                  (o) => o.labelAm.trim() || o.labelEn.trim()
                );
                if ((!pollTitleAm.trim() && !pollTitleEn.trim()) || validOptions.length < 2) {
                  setFeedback(
                    getText(
                      lang,
                      'እባክዎ ርዕስ እና ቢያንስ 2 የድምጽ መስጫ ምርጫዎችን ያስገቡ።',
                      'Please enter a title and at least 2 voting options.'
                    )
                  );
                  return;
                }
                onCreatePoll({
                  pollType,
                  titleAm: pollTitleAm.trim() || pollTitleEn.trim(),
                  titleEn: pollTitleEn.trim() || pollTitleAm.trim(),
                  descriptionAm: pollDescAm.trim() || pollDescEn.trim(),
                  descriptionEn: pollDescEn.trim() || pollDescAm.trim(),
                  closesAt: pollClosesAt,
                  createdBy: `${currentUser.fullNameEn} (${ROLE_LABELS[currentUser.role].en})`,
                  options: validOptions.map((o, idx) => ({
                    id: `opt-${Date.now()}-${idx}`,
                    labelAm: o.labelAm.trim() || o.labelEn.trim(),
                    labelEn: o.labelEn.trim() || o.labelAm.trim(),
                    voterIds: [],
                  })),
                });
                setPollTitleAm('');
                setPollTitleEn('');
                setPollDescAm('');
                setPollDescEn('');
                setPollOptionsDraft([
                  { labelAm: '', labelEn: '' },
                  { labelAm: '', labelEn: '' },
                ]);
                setFeedback(
                  getText(
                    lang,
                    'የአባላት ድምጽ መስጫው ተከፍቶ ለአባላት ሁሉ ቀርቧል።',
                    'Voting poll published and open for all members.'
                  )
                );
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  value={pollType}
                  onChange={(e) =>
                    setPollType(e.target.value as 'decision' | 'election')
                  }
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                >
                  <option value="decision">{getText(lang, 'የዕድር ውሳኔ (Decision)', 'Edir Decision')}</option>
                  <option value="election">{getText(lang, 'ምርጫ (Election)', 'Election')}</option>
                </select>
                <input
                  type="date"
                  value={pollClosesAt}
                  onChange={(e) => setPollClosesAt(e.target.value)}
                  className="px-3 py-2 text-xs font-mono border border-slate-200 rounded-lg"
                />
                <div className="text-[11px] text-slate-500 flex items-center">
                  {getText(lang, 'እያንዳንዱ ንቁ አባል 1 ድምጽ መስጠት ይችላል', '1 vote per active member')}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder={getText(lang, 'የድምጽ መስጫ ርዕስ (አማርኛ) *', 'Poll Title (Amharic) *')}
                  value={pollTitleAm}
                  onChange={(e) => setPollTitleAm(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder={getText(lang, 'የድምጽ መስጫ ርዕስ (English)', 'Poll Title (English)')}
                  value={pollTitleEn}
                  onChange={(e) => setPollTitleEn(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder={getText(lang, 'አጭር ማብራሪያ (አማርኛ)', 'Description (Amharic)')}
                  value={pollDescAm}
                  onChange={(e) => setPollDescAm(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  placeholder={getText(lang, 'አጭር ማብራሪያ (English)', 'Description (English)')}
                  value={pollDescEn}
                  onChange={(e) => setPollDescEn(e.target.value)}
                  className="px-3 py-2 text-xs border border-slate-200 rounded-lg"
                />
              </div>

              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#064E3B]">
                    {getText(lang, 'የምርጫ / የውሳኔ አማራጮች (ቢያንስ 2)', 'Choices / Candidates (min 2)')}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setPollOptionsDraft((prev) => [...prev, { labelAm: '', labelEn: '' }])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-[#064E3B] bg-[#064E3B]/10 hover:bg-[#064E3B]/15 rounded-lg cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{getText(lang, 'አማራጭ ጨምር', 'Add Option')}</span>
                  </button>
                </div>

                {pollOptionsDraft.map((opt, idx) => (
                  <div key={idx} className="flex flex-col sm:flex-row gap-2 items-center">
                    <input
                      type="text"
                      placeholder={getText(
                        lang,
                        `አማራጭ ${idx + 1} (አማርኛ)`,
                        `Option ${idx + 1} (Amharic)`
                      )}
                      value={opt.labelAm}
                      onChange={(e) =>
                        setPollOptionsDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, labelAm: e.target.value } : item
                          )
                        )
                      }
                      className="flex-1 w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                    <input
                      type="text"
                      placeholder={getText(
                        lang,
                        `አማራጭ ${idx + 1} (English)`,
                        `Option ${idx + 1} (English)`
                      )}
                      value={opt.labelEn}
                      onChange={(e) =>
                        setPollOptionsDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, labelEn: e.target.value } : item
                          )
                        )
                      }
                      className="flex-1 w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                    />
                    {pollOptionsDraft.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPollOptionsDraft((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-2 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <button
                type="submit"
                className="px-5 py-2.5 bg-[#064E3B] hover:bg-[#047857] text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                {getText(lang, 'ድምጽ መስጫውን ክፈት እና ለአባላት ልቀቅ', 'Publish Poll / Election')}
              </button>
            </form>
          </section>

          {/* Existing Polls & Live Tallies */}
          <section className="space-y-4">
            {state.polls.map((poll) => {
              const totalPollVotes = poll.options.reduce(
                (sum, o) => sum + o.voterIds.length,
                0
              );
              return (
                <div
                  key={poll.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="px-2 py-0.5 text-[11px] font-bold bg-[#F59E0B]/15 text-[#D97706] rounded">
                          {poll.pollType === 'election'
                            ? getText(lang, 'ምርጫ', 'Election')
                            : getText(lang, 'ውሳኔ', 'Decision')}
                        </span>
                        <span
                          className={`px-2 py-0.5 text-[11px] font-bold rounded ${
                            poll.status === 'open'
                              ? 'bg-[#047857]/10 text-[#047857]'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {poll.status === 'open'
                            ? getText(lang, 'ክፍት (Open)', 'Open')
                            : getText(lang, 'ተዘግቷል (Closed)', 'Closed')}
                        </span>
                        <span className="text-xs text-slate-500 font-mono">
                          {getText(lang, 'መዝጊያ፡', 'Closes:')} {poll.closesAt}
                        </span>
                      </div>
                      <h3 className="text-base font-bold text-[#064E3B] mt-2">
                        {getText(lang, poll.titleAm, poll.titleEn)}
                      </h3>
                      {(poll.descriptionAm || poll.descriptionEn) && (
                        <p className="text-xs text-slate-600 mt-1">
                          {getText(lang, poll.descriptionAm, poll.descriptionEn)}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        onTogglePollStatus(
                          poll.id,
                          poll.status === 'open' ? 'closed' : 'open'
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-[#064E3B] rounded-lg cursor-pointer shrink-0"
                    >
                      {poll.status === 'open' ? (
                        <>
                          <Lock className="w-3.5 h-3.5 text-[#D97706]" />
                          <span>{getText(lang, 'ድምጽ መስጫ ዝጋ', 'Close Poll')}</span>
                        </>
                      ) : (
                        <>
                          <Unlock className="w-3.5 h-3.5 text-[#047857]" />
                          <span>{getText(lang, 'ድጋሚ ክፈት', 'Reopen Poll')}</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {poll.options.map((opt) => {
                      const pct =
                        totalPollVotes > 0
                          ? Math.round((opt.voterIds.length / totalPollVotes) * 100)
                          : 0;
                      return (
                        <div key={opt.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800">
                              {getText(lang, opt.labelAm, opt.labelEn)}
                            </span>
                            <span className="font-mono font-bold text-[#064E3B] tabular-nums">
                              {opt.voterIds.length} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-[#064E3B] rounded-full transition-all"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-xs text-slate-500 font-mono">
                    {getText(lang, 'ጠቅላላ ድምጽ ሰጪዎች፡', 'Total votes cast:')}{' '}
                    <strong>{totalPollVotes}</strong>
                  </p>
                </div>
              );
            })}
          </section>
        </div>
      )}
    </div>
  );
};
