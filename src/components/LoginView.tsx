import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Lock, ShieldCheck, User, X } from 'lucide-react';
import {
  GoogleAuthProvider,
  getAdditionalUserInfo,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from '../firebase';
import { Language, MemberRecord } from '../types';
import { COPY, ORG_NAME, getText } from '../i18n';
import { DEFAULT_TEMP_PASSWORD, verifyPassword } from '../utils/password';
import { OfflineIndicator } from './OfflineIndicator';

export interface GoogleAuthPayload {
  email: string;
  displayName: string;
  photoURL?: string;
}

interface LoginViewProps {
  lang: Language;
  members: MemberRecord[];
  isSyncingInitial?: boolean;
  firestoreError?: string | null;
  googleAuthNotice?: string | null;
  onRetrySync?: () => void;
  onResetAuth?: () => void;
  onLoginSuccess: (member: MemberRecord, usedDefaultTemp?: boolean) => void;
  onGoogleSignIn: (payload: GoogleAuthPayload) => {
    ok: boolean;
    pendingSync?: boolean;
    messageAm?: string;
    messageEn?: string;
  };
}

function normalizeName(value: string): string {
  const ethMap: Record<string, string> = {
    ሐ: 'ሀ', ሑ: 'ሁ', ሒ: 'ሂ', ሓ: 'ሃ', ሔ: 'ሄ', ሕ: 'ህ', ሖ: 'ሆ',
    ኀ: 'ሀ', ኁ: 'ሁ', ኂ: 'ሂ', ኃ: 'ሃ', ኄ: 'ሄ', ኅ: 'ህ', ኆ: 'ሆ',
    ሠ: 'ሰ', ሡ: 'ሱ', ሢ: 'ሲ', ሣ: 'ሳ', ሤ: 'ሴ', ሥ: 'ስ', ሦ: 'ሶ',
    ዐ: 'አ', ዑ: 'ኡ', ዒ: 'ኢ', ዓ: 'ኣ', ዔ: 'ኤ', ዕ: 'እ', ዖ: 'ኦ',
    ፀ: 'ጸ', ፁ: 'ጹ', ፂ: 'ጺ', ፃ: 'ጻ', ጼ: 'ጼ', ፅ: 'ጽ', ፆ: 'ጾ',
  };
  return value
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .split('')
    .map((ch) => ethMap[ch] || ch)
    .join('');
}

const SUGGESTED_FIRESTORE_RULES = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} {
      allow read, write: if request.auth != null;
    }
  }
}`;

export const LoginView: React.FC<LoginViewProps> = ({
  lang,
  members,
  isSyncingInitial = false,
  firestoreError = null,
  googleAuthNotice = null,
  onRetrySync,
  onResetAuth,
  onLoginSuccess,
  onGoogleSignIn,
}) => {
  const [fullNameInput, setFullNameInput] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [password, setPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);
  const [pendingCredentials, setPendingCredentials] = useState<{
    query: string;
    password: string;
    memberId?: string | null;
  } | null>(null);
  const attemptedSilentAnonRef = useRef(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  const ensureMembersHydratedSilently = () => {
    if (
      auth.currentUser ||
      members.length > 0 ||
      attemptedSilentAnonRef.current
    ) {
      return;
    }
    attemptedSilentAnonRef.current = true;
    void signInAnonymously(auth).catch(() => {
      // Silent background attempt: if Anonymous Auth is disabled, submit handles guidance
    });
  };

  // Instant 1-or-2-letter smart name autocomplete (prefix & word-start ranked first)
  const nameSuggestions = useMemo(() => {
    const q = normalizeName(fullNameInput);
    if (!q || !showSuggestions) return [];
    const qCompact = q.replace(/\s+/g, '');

    const scored: { member: MemberRecord; rank: number }[] = [];
    for (const m of members) {
      const am = normalizeName(m.fullNameAm || '');
      const en = normalizeName(m.fullNameEn || '');
      const code = (m.memberCode || '').toLowerCase();
      const phone = (m.phone || '').replace(/\s+/g, '');
      const words = [...am.split(' '), ...en.split(' ')].filter(Boolean);

      let rank = -1;
      if (am.startsWith(q) || en.startsWith(q)) {
        rank = 0;
      } else if (words.some((w) => w.startsWith(q))) {
        rank = 1;
      } else if (code.includes(q) || (qCompact && phone.includes(qCompact))) {
        rank = 2;
      } else if (am.includes(q) || en.includes(q)) {
        rank = 3;
      }

      if (rank !== -1) {
        scored.push({ member: m, rank });
      }
    }

    scored.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return (a.member.fullNameAm || '').localeCompare(b.member.fullNameAm || '');
    });

    return scored.slice(0, 12).map((s) => s.member);
  }, [fullNameInput, members, showSuggestions]);

  const verifyMemberCredentials = async (
    query: string,
    rawPassword: string,
    preferredMemberId?: string | null
  ) => {
    let matched =
      (preferredMemberId
        ? members.find((m) => m.id === preferredMemberId)
        : undefined) ||
      members.find(
        (m) =>
          normalizeName(m.fullNameAm) === query ||
          normalizeName(m.fullNameEn) === query ||
          m.memberCode.toLowerCase() === query ||
          m.phone.replace(/\s+/g, '') === query.replace(/\s+/g, '') ||
          m.email.toLowerCase() === query ||
          (m.googleEmail && m.googleEmail.toLowerCase() === query)
      );

    if (!matched) {
      const partialMatches = members.filter(
        (m) =>
          normalizeName(m.fullNameAm).includes(query) ||
          normalizeName(m.fullNameEn).includes(query)
      );
      if (partialMatches.length === 1) {
        matched = partialMatches[0];
      } else if (partialMatches.length > 1) {
        setShowSuggestions(true);
        setErrorMsg(
          getText(
            lang,
            'ተመሳሳይ ስም ያላቸው አባላት ተገኝተዋል። እባክዎ ከዝርዝሩ ውስጥ ሙሉ ስምዎን ይምረጡ።',
            'Multiple matching names found. Please select your full name from the suggestions.'
          )
        );
        return;
      }
    }

    if (!matched) {
      setErrorMsg(
        getText(
          lang,
          'ይህ ስም በአባላት መዝገብ ውስጥ አልተገኘም። እባክዎ ትክክለኛ ሙሉ ስምዎን ያስገቡ።',
          'Full name not found in member registry. Please check spelling and try again.'
        )
      );
      return;
    }

    if (matched.accessStatus === 'suspended' || matched.locked) {
      setErrorMsg(
        getText(
          lang,
          'ይህ መለያ በሲስተም አስተዳዳሪ (ምስጋና ተስፋዬ) ታግዷል ወይም ተቆልፏል። እባክዎ የሲስተም አስተዳዳሪውን ያነጋግሩ።',
          'This account is suspended or locked. Please contact Misgana Tesfaye (Auditor & IT System Admin).'
        )
      );
      return;
    }

    if (matched.accessStatus === 'pending' || matched.approvalStatus !== 'approved') {
      setErrorMsg(
        getText(
          lang,
          'መለያዎ የዋና ሰብሳቢ ማጽደቂያ እና የሲስተም አስተዳዳሪ (ምስጋና ተስፋዬ) የመግቢያ ፈቃድ በመጠባበቅ ላይ ነው።',
          'Your account is awaiting Chairman approval and IT System Admin (Misgana Tesfaye) access activation.'
        )
      );
      return;
    }

    const validLocalPassword = await verifyPassword(
      rawPassword,
      matched.passwordHash
    );

    let validFirebasePassword = false;
    if (!validLocalPassword && matched.email) {
      try {
        await signInWithEmailAndPassword(auth, matched.email, rawPassword);
        validFirebasePassword = true;
      } catch {
        validFirebasePassword = false;
      }
    }

    if (!validLocalPassword && !validFirebasePassword) {
      setErrorMsg(
        getText(
          lang,
          'የገባው የይለፍ ቃል ትክክል አይደለም። የመጀመሪያ ጊዜ ተጠቃሚ ከሆኑ ነባሪውን Edir@1234 ወይም ከአስተዳዳሪ የተሰጠዎትን ጊዜያዊ ቃል ይጠቀሙ።',
          'Incorrect password. If logging in for the first time, enter Edir@1234 or the temporary password given by IT Admin.'
        )
      );
      return;
    }

    const tempPwd = matched.defaultTempPassword || DEFAULT_TEMP_PASSWORD;
    const usedDefaultTemp =
      Boolean(matched.mustChangePassword) || rawPassword === tempPwd;

    onLoginSuccess(matched, usedDefaultTemp);
  };

  useEffect(() => {
    if (!pendingCredentials) return;
    if (firestoreError) {
      setPendingCredentials(null);
      setLoading(false);
      return;
    }
    if (isSyncingInitial || members.length === 0) return;

    const creds = pendingCredentials;
    setPendingCredentials(null);
    void verifyMemberCredentials(
      creds.query,
      creds.password,
      creds.memberId
    ).finally(() => {
      setLoading(false);
    });
  }, [pendingCredentials, isSyncingInitial, members, firestoreError]);

  const handleGoogleClick = async () => {
    setErrorMsg('');
    setInfoMsg('');
    setLoading(true);
    try {
      const provider = new GoogleAuthProvider();
      provider.addScope('email');
      provider.addScope('profile');
      provider.setCustomParameters({ prompt: 'select_account' });
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      const additionalInfo = getAdditionalUserInfo(result);
      const profile = additionalInfo?.profile as Record<string, unknown> | undefined;
      const resolvedEmail =
        user.email ||
        user.providerData?.find((p) => Boolean(p?.email))?.email ||
        (typeof profile?.email === 'string' ? profile.email : '') ||
        '';

      if (!resolvedEmail) {
        setErrorMsg(
          getText(
            lang,
            'ከGoogle መለያዎ ኢሜይል ማግኘት አልተቻለም። በFirebase Console (Authentication → Settings → User account linking) ውስጥ "Link accounts that use the same email" መመረጡን ያረጋግጡ።',
            'Unable to read email from Google token. Check Firebase Console → Authentication → Settings → User account linking and enable email linking.'
          )
        );
        return;
      }

      const resolvedName =
        user.displayName ||
        user.providerData?.find((p) => Boolean(p?.displayName))?.displayName ||
        (typeof profile?.name === 'string' ? profile.name : '') ||
        resolvedEmail.split('@')[0];

      const resolvedPhoto =
        user.photoURL ||
        user.providerData?.find((p) => Boolean(p?.photoURL))?.photoURL ||
        (typeof profile?.picture === 'string' ? profile.picture : undefined);

      const res = onGoogleSignIn({
        email: resolvedEmail,
        displayName: resolvedName,
        photoURL: resolvedPhoto,
      });
      if (!res.ok && !res.pendingSync) {
        setInfoMsg(getText(lang, res.messageAm || '', res.messageEn || ''));
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg(
          getText(
            lang,
            'የGoogle መግቢያ መስኮቱ ተዘግቷል። እባክዎ እንደገና ይሞክሩ።',
            'Google Sign-In popup was closed before completing.'
          )
        );
      } else if (code === 'auth/operation-not-allowed') {
        setErrorMsg(
          getText(
            lang,
            'በFirebase Console (Authentication → Sign-in method) ውስጥ Google Sign-In መንቃቱን ያረጋግጡ።',
            'Please enable Google Sign-In in Firebase Console (Authentication → Sign-in method) for project performance-tracker-fcd90.'
          )
        );
      } else if (code === 'auth/unauthorized-domain') {
        setErrorMsg(
          getText(
            lang,
            'ይህ ዶሜይን በFirebase Console (Authentication → Settings → Authorized domains) ውስጥ መጨመር አለበት።',
            'Add this app domain to Firebase Console → Authentication → Settings → Authorized domains.'
          )
        );
      } else {
        setErrorMsg(
          getText(
            lang,
            'በGoogle መግባት አልተቻለም። እባክዎ እንደገና ይሞክሩ።',
            'Google Sign-In failed. Please try again or sign in with your credentials.'
          )
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setInfoMsg('');
    setShowSuggestions(false);

    const query = normalizeName(fullNameInput);
    if (!query) {
      setErrorMsg(
        getText(
          lang,
          'እባክዎ የተመዘገበ ሙሉ ስምዎን (በአማርኛ ወይም በእንግሊዝኛ) ያስገቡ።',
          'Please enter your registered full name (Amharic or English).'
        )
      );
      return;
    }
    if (!password.trim()) {
      setErrorMsg(
        getText(
          lang,
          'እባክዎ የይለፍ ቃልዎን ያስገቡ (አዲስ ከሆነ ነባሪው Edir@1234 ነው)።',
          'Please enter your password (default temporary password is Edir@1234).'
        )
      );
      return;
    }

    setLoading(true);
    try {
      if (!auth.currentUser) {
        try {
          await signInAnonymously(auth);
        } catch (anonErr: unknown) {
          const code = (anonErr as { code?: string })?.code || '';
          if (
            code === 'auth/operation-not-allowed' ||
            code === 'auth/admin-restricted-operation'
          ) {
            setErrorMsg(
              getText(
                lang,
                'በስም እና የይለፍ ቃል ለመግባት በFirebase Console (Authentication → Sign-in method) ውስጥ Anonymous Sign-In መንቃት አለበት፤ ወይም ከታች "በGoogle ይግቡ" የሚለውን ይጠቀሙ።',
                'Enable Anonymous Sign-In in Firebase Console (Authentication → Sign-in method) for name/password lookup, or sign in with Google below.'
              )
            );
          } else {
            setErrorMsg(
              getText(
                lang,
                'ከFirebase ጋር መገናኘት አልተቻለም። እባክዎ "በGoogle ይግቡ" የሚለውን ይሞክሩ።',
                'Unable to authenticate with Firebase. Please try "Sign in with Google".'
              )
            );
          }
          setLoading(false);
          return;
        }
        setPendingCredentials({
          query,
          password: password.trim(),
          memberId: selectedMemberId,
        });
        return;
      }

      if (isSyncingInitial || members.length === 0) {
        setPendingCredentials({
          query,
          password: password.trim(),
          memberId: selectedMemberId,
        });
        return;
      }

      await verifyMemberCredentials(query, password.trim(), selectedMemberId);
      setLoading(false);
    } catch {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-b from-[#064E3B]/[0.06] via-slate-50 to-amber-50/40 flex flex-col">
      {/* Branded Deep Forest Green & Gold Header */}
      <header className="w-full bg-[#064E3B] text-white border-b-2 border-[#D97706] shadow-md shadow-[#064E3B]/15 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/logo_27d4fad1.png"
              alt="Aleta Wondo Youth Mutual Aid Edir Emblem"
              className="w-10 h-10 rounded-full object-cover border-2 border-[#F59E0B] bg-white shrink-0 shadow-xs"
              referrerPolicy="no-referrer"
            />
            <div className="min-w-0 leading-tight">
              <span className="block font-bold text-xs sm:text-sm md:text-base text-white truncate">
                {ORG_NAME.am}
              </span>
              <span className="block text-[10px] sm:text-xs text-[#F59E0B] font-semibold truncate">
                {ORG_NAME.en}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-md mx-auto px-4 sm:px-6 py-8 sm:py-12 flex items-center">
        {/* Elevated Brand Sign-in Card */}
        <section className="w-full bg-white border border-[#064E3B]/15 rounded-2xl shadow-lg shadow-[#064E3B]/5 overflow-hidden">
          <div className="h-1.5 bg-gradient-to-r from-[#064E3B] via-[#047857] to-[#D97706]" />
          <div className="p-6 sm:p-8">
            <div className="flex items-center gap-4 mb-6 pb-5 border-b border-slate-100">
              <img
                src="/assets/aistudio/logo_27d4fad1.png"
                alt="Edir Official Seal"
                className="w-16 h-16 rounded-full object-cover border-2 border-[#D97706] shrink-0 shadow-xs"
                referrerPolicy="no-referrer"
              />
              <div>
                <h1 className="text-lg sm:text-xl font-bold text-[#064E3B] leading-snug text-balance">
                  {ORG_NAME.am}
                </h1>
                <p className="text-xs font-semibold text-[#047857] mt-0.5">
                  {ORG_NAME.en}
                </p>
                <p className="text-xs text-slate-600 mt-1 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                  <span>{getText(lang, ORG_NAME.addressAm, ORG_NAME.addressEn)}</span>
                </p>
              </div>
            </div>

            <h2 className="text-base font-bold text-[#064E3B]">
              {COPY[lang].loginTitle}
            </h2>
            <p className="text-xs text-slate-600 mt-1 mb-5">
              {COPY[lang].loginSubtitle}
            </p>

            {isSyncingInitial && (
              <div className="mb-4 p-3 text-xs text-[#064E3B] bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-[#047857] animate-pulse shrink-0" />
                <span>
                  {getText(
                    lang,
                    'የቀጥታ መረጃ ከFirestore በመጫን ላይ...',
                    'Connecting to live Firestore database...'
                  )}
                </span>
              </div>
            )}

            {firestoreError && (
              <div className="mb-4 p-3.5 text-xs text-amber-950 bg-amber-50 border border-amber-300 rounded-xl space-y-2">
                <div className="font-bold">
                  {getText(
                    lang,
                    `የFirestore ግንኙነት ስህተት: ${firestoreError}`,
                    `Firestore connection error: ${firestoreError}`
                  )}
                </div>
                {firestoreError.toLowerCase().includes('permission') && (
                  <>
                    <p className="text-[11px] text-amber-900 leading-relaxed">
                      {getText(
                        lang,
                        'በFirebase Console (performance-tracker-fcd90 → Firestore Database → Rules) ውስጥ ከታች ያለውን ህግ አስገብተው Publish ይጫኑ፦',
                        'Open Firebase Console (performance-tracker-fcd90 → Firestore Database → Rules), paste these rules, and click Publish:'
                      )}
                    </p>
                    <pre className="p-2 rounded-lg bg-white/90 border border-amber-200 text-[10px] font-mono text-slate-800 overflow-x-auto select-all">
                      {SUGGESTED_FIRESTORE_RULES}
                    </pre>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <a
                        href="https://console.firebase.google.com/project/performance-tracker-fcd90/firestore/databases/-default-/rules"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-[#D97706] hover:bg-[#B45309] text-white text-[11px] font-semibold"
                      >
                        {getText(lang, 'Firebase Rules ክፈት ↗', 'Open Firebase Rules ↗')}
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(SUGGESTED_FIRESTORE_RULES);
                          setCopiedRules(true);
                          setTimeout(() => setCopiedRules(false), 2000);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-[#064E3B] text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {copiedRules
                          ? getText(lang, 'ተቀድቷል ✓', 'Copied ✓')
                          : getText(lang, 'ህጉን ቅዳ (Copy)', 'Copy Rules')}
                      </button>
                      {onRetrySync && (
                        <button
                          type="button"
                          onClick={onRetrySync}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-200 hover:bg-amber-300 text-amber-950 text-[11px] font-semibold cursor-pointer"
                        >
                          {getText(lang, 'እንደገና ሞክር', 'Retry')}
                        </button>
                      )}
                      {onResetAuth && (
                        <button
                          type="button"
                          onClick={onResetAuth}
                          className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 text-[11px] font-semibold cursor-pointer"
                        >
                          {getText(lang, 'መለያ ቀይር', 'Sign Out')}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {googleAuthNotice && !infoMsg && (
              <div className="mb-4 p-3 text-xs text-slate-900 bg-[#F59E0B]/15 border border-[#D97706]/40 rounded-xl">
                {googleAuthNotice}
              </div>
            )}

            <form onSubmit={handleFormSubmit} className="space-y-4">
              <div className="relative">
                <label className="block text-xs font-bold text-[#064E3B] mb-1.5">
                  {COPY[lang].emailOrPhone}
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-[#047857] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={fullNameInput}
                    onChange={(e) => {
                      ensureMembersHydratedSilently();
                      setFullNameInput(e.target.value);
                      setSelectedMemberId(null);
                      setShowSuggestions(true);
                    }}
                    onFocus={() => {
                      ensureMembersHydratedSilently();
                      setShowSuggestions(true);
                    }}
                    onBlur={() => setTimeout(() => setShowSuggestions(false), 180)}
                    placeholder={getText(
                      lang,
                      '1 ወይም 2 ፊደል ይጻፉ (ምሳሌ፡ አሚ / Am)...',
                      'Type 1–2 letters (e.g., Am / አሚ)...'
                    )}
                    autoComplete="off"
                    className="w-full pl-9 pr-9 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#064E3B]/20 focus:border-[#064E3B] bg-white"
                  />
                  {fullNameInput && (
                    <button
                      type="button"
                      aria-label={getText(lang, 'አጽዳ', 'Clear')}
                      onMouseDown={(ev) => {
                        ev.preventDefault();
                        setFullNameInput('');
                        setSelectedMemberId(null);
                        setShowSuggestions(false);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {selectedMemberId && (
                  <p className="mt-1 text-[11px] font-semibold text-[#047857]">
                    {getText(
                      lang,
                      '✓ ስምዎ ተመርጧል — አሁን የይለፍ ቃልዎን ያስገቡ።',
                      '✓ Member selected — now enter your password.'
                    )}
                  </p>
                )}

                {nameSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 mt-1 max-h-64 overflow-y-auto bg-white border border-[#064E3B]/25 rounded-xl shadow-lg z-20 divide-y divide-slate-100">
                    {nameSuggestions.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          setFullNameInput(getText(lang, m.fullNameAm, m.fullNameEn));
                          setSelectedMemberId(m.id);
                          setShowSuggestions(false);
                          setErrorMsg('');
                          setTimeout(() => passwordInputRef.current?.focus(), 20);
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-[#064E3B]/5 flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <span className="block text-xs font-bold text-[#064E3B] truncate">
                            {m.fullNameAm}
                          </span>
                          <span className="block text-[11px] text-slate-500 truncate">
                            {m.fullNameEn}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-50 text-[#064E3B] border border-emerald-200 shrink-0">
                          {m.memberCode}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-[#064E3B]">
                    {COPY[lang].password}
                  </label>
                  <span className="text-[11px] font-mono text-[#D97706] font-semibold">
                    {getText(lang, 'ነባሪ፡ Edir@1234', 'Default: Edir@1234')}
                  </span>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#047857] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    ref={passwordInputRef}
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#064E3B]/20 focus:border-[#064E3B] bg-white"
                  />
                </div>
              </div>

              {errorMsg && (
                <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl">
                  {errorMsg}
                </div>
              )}

              {infoMsg && (
                <div className="p-3 text-xs text-slate-900 bg-[#F59E0B]/15 border border-[#D97706]/40 rounded-xl">
                  {infoMsg}
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full inline-flex items-center justify-center gap-2 py-3 px-4 bg-[#064E3B] hover:bg-[#047857] text-white text-sm font-bold rounded-xl transition-colors cursor-pointer disabled:opacity-60 shadow-xs"
              >
                <span>{COPY[lang].signIn}</span>
                <ArrowRight className="w-4 h-4 text-[#F59E0B]" />
              </button>
            </form>

            <div className="relative my-5">
              <div className="absolute inset-0 flex items-center">
                <div className="w-full border-t border-slate-200" />
              </div>
              <div className="relative flex justify-center text-xs">
                <span className="px-2.5 bg-white text-slate-400">
                  {getText(lang, 'ወይም', 'or')}
                </span>
              </div>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleClick}
              className="w-full inline-flex items-center justify-center gap-2.5 py-2.5 px-4 bg-white hover:bg-slate-50 border border-[#064E3B]/25 text-[#064E3B] text-sm font-semibold rounded-xl transition-colors cursor-pointer disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>
                {getText(
                  lang,
                  'በGoogle ይግቡ (የአስተዳዳሪ / የተፈቀደለት መለያ)',
                  'Sign in with Google (Admin & Authorized)'
                )}
              </span>
            </button>

            <p className="mt-5 text-[11px] text-slate-600 leading-relaxed bg-slate-50 border border-slate-100 rounded-xl p-3">
              {getText(
                lang,
                'አባላት በሙሉ ስማቸው እና በጊዜያዊ የይለፍ ቃል (Edir@1234) ከገቡ በኋላ ወዲያውኑ የራሳቸውን የግል የይለፍ ቃል በስርዓቱ ውስጥ መቀየር ይችላሉ (ምንም ኢሜይል አይላክም)።',
                'Members sign in using their registered full name and temporary password (Edir@1234), then update their personal password directly inside their profile—no emails sent.'
              )}
            </p>
          </div>
        </section>
      </main>
      <OfflineIndicator lang={lang} />
    </div>
  );
};
