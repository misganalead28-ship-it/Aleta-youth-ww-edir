import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  CreditCard,
  Megaphone,
  ShieldAlert,
  X,
} from 'lucide-react';
import { EdirNotification, EdirState, Language, MemberRecord } from '../types';
import { getText } from '../i18n';
import {
  FeedNotificationItem,
  buildPersonalizedNotificationFeed,
  getNotificationPermission,
  isBrowserPushSupported,
  requestPushPermission,
  showBrowserPushNotification,
} from '../utils/pushNotifications';

interface NotificationBellProps {
  lang: Language;
  currentUser: MemberRecord;
  state: EdirState;
  syntheticReadIds?: Set<string>;
  onMarkRead: (notifId: string, isSynthetic: boolean) => void;
  onMarkAllRead: (items: FeedNotificationItem[]) => void;
  onNavigateAction?: (actionTab?: EdirNotification['actionTab']) => void;
}

type InboxFilter = 'all' | 'payments' | 'edir';

export const NotificationBell: React.FC<NotificationBellProps> = ({
  lang,
  currentUser,
  state,
  syntheticReadIds,
  onMarkRead,
  onMarkAllRead,
  onNavigateAction,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<InboxFilter>('all');
  const [pushPerm, setPushPerm] = useState(() => getNotificationPermission());

  const feed = useMemo(
    () =>
      buildPersonalizedNotificationFeed(
        currentUser,
        state,
        lang,
        syntheticReadIds
      ),
    [currentUser, state, lang, syntheticReadIds]
  );

  const unreadCount = feed.filter((f) => !f.read).length;

  const filteredFeed = useMemo(() => {
    if (filter === 'payments') {
      return feed.filter(
        (f) =>
          f.category === 'payment_reminder' ||
          f.category === 'penalty_alert' ||
          f.category === 'receipt_status'
      );
    }
    if (filter === 'edir') {
      return feed.filter(
        (f) =>
          f.category === 'announcement' ||
          f.category === 'meeting' ||
          f.category === 'directive' ||
          f.category === 'emergency'
      );
    }
    return feed;
  }, [feed, filter]);

  const handleEnablePush = async () => {
    const res = await requestPushPermission();
    setPushPerm(res);
    if (res === 'granted') {
      await showBrowserPushNotification(
        getText(
          lang,
          'የአለታ ወንዶ ዕድር — የስልክ/ብራውዘር ማሳወቂያ ነቅቷል',
          'Aleta Wondo Edir — Push Notifications Enabled'
        ),
        getText(
          lang,
          'የክፍያ ማስታወሻዎች፣ የቅጣት ማንቂያዎች እና የዕድር መልዕክቶች በቀጥታ በዚህ መሣሪያ ይደርስዎታል (ያለ ኢሜይል)።',
          'Payment reminders, late-penalty alerts, and Edir announcements will arrive directly on this device (zero email).'
        ),
        'edir-push-enabled'
      );
    }
  };

  const getCategoryIcon = (item: FeedNotificationItem) => {
    if (item.category === 'penalty_alert') {
      return <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />;
    }
    if (
      item.category === 'payment_reminder' ||
      item.category === 'receipt_status'
    ) {
      return <CreditCard className="w-4 h-4 text-[#D97706] shrink-0" />;
    }
    if (item.category === 'emergency') {
      return <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />;
    }
    return <Megaphone className="w-4 h-4 text-[#047857] shrink-0" />;
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={getText(lang, 'ማሳወቂያዎች', 'Notifications')}
        title={getText(lang, 'ማሳወቂያዎች', 'Notifications')}
        className="relative inline-flex items-center justify-center p-2 text-white bg-white/10 hover:bg-white/20 border border-white/15 rounded-lg cursor-pointer transition-colors"
      >
        <Bell className="w-4 h-4 text-[#F59E0B]" />
        {unreadCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#F59E0B] text-[#064E3B] text-[10px] font-extrabold font-mono flex items-center justify-center shadow-xs">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <>
          {/* Click-away backdrop */}
          <div
            className="fixed inset-0 z-40 bg-black/20 sm:bg-transparent"
            onClick={() => setOpen(false)}
          />

          <div
            role="dialog"
            aria-label={getText(lang, 'የማሳወቂያ ማዕከል', 'Notification Center')}
            className="fixed sm:absolute right-3 left-3 sm:left-auto sm:right-0 top-16 sm:top-12 z-50 sm:w-[410px] max-h-[82vh] flex flex-col bg-white text-slate-900 border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="bg-[#064E3B] text-white px-4 py-3 flex items-center justify-between gap-2 border-b-2 border-[#D97706]">
              <div className="flex items-center gap-2 min-w-0">
                <BellRing className="w-4 h-4 text-[#F59E0B] shrink-0" />
                <div className="min-w-0">
                  <h3 className="text-xs sm:text-sm font-bold truncate">
                    {getText(lang, 'ማሳወቂያዎች (ያለ ኢሜይል)', 'Notifications (In-App & Push)')}
                  </h3>
                  <p className="text-[10px] text-white/80 truncate">
                    {getText(
                      lang,
                      `${unreadCount} ያልተነበቡ · በመተግበሪያ እና Push ብቻ`,
                      `${unreadCount} unread · Delivered in-app & device push`
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => onMarkAllRead(feed)}
                    title={getText(lang, 'ሁሉንም አንብቤያለሁ', 'Mark all read')}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold bg-white/15 hover:bg-white/25 text-white rounded-md cursor-pointer"
                  >
                    <CheckCheck className="w-3 h-3 text-[#F59E0B]" />
                    <span>{getText(lang, 'ሁሉንም አንብብ', 'Read All')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="p-1 text-white/80 hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Device Push Permission Bar */}
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              {!isBrowserPushSupported() ? (
                <p className="text-[11px] text-slate-600 flex items-center gap-1.5">
                  <BellOff className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>
                    {getText(
                      lang,
                      'በዚህ መተግበሪያ ውስጥ ማሳወቂያዎች ሁልጊዜ ይታያሉ (ኢሜይል አይላክም)።',
                      'In-app alerts are active (no emails sent).'
                    )}
                  </span>
                </p>
              ) : pushPerm === 'granted' ? (
                <p className="text-[11px] text-[#047857] font-semibold flex items-center gap-1.5">
                  <BellRing className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {getText(
                      lang,
                      'የመሣሪያ Push ማሳወቂያ ነቅቷል (ያለ ኢሜይል)',
                      'Device Push Notifications Active (Zero Email)'
                    )}
                  </span>
                </p>
              ) : pushPerm === 'denied' ? (
                <p className="text-[11px] text-amber-800 flex items-center gap-1.5">
                  <BellOff className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
                  <span>
                    {getText(
                      lang,
                      'የብራውዘር Push ታግዷል፤ የውስጥ ማሳወቂያዎች ግን ይሰራሉ።',
                      'Browser push blocked — check site permissions. In-app inbox still works.'
                    )}
                  </span>
                </p>
              ) : (
                <>
                  <span className="text-[11px] text-slate-700 font-medium">
                    {getText(
                      lang,
                      'ቀጥታ የስልክ/ብራውዘር ማሳወቂያ ያንቁ (ያለ ኢሜይል)',
                      'Enable Device Push Alerts (No Email)'
                    )}
                  </span>
                  <button
                    type="button"
                    onClick={handleEnablePush}
                    className="px-2.5 py-1 bg-[#D97706] hover:bg-[#F59E0B] text-white text-[11px] font-bold rounded-md cursor-pointer shrink-0"
                  >
                    {getText(lang, 'አንቃ', 'Enable Push')}
                  </button>
                </>
              )}
            </div>

            {/* Filter Bar */}
            <div className="px-4 py-2 border-b border-slate-100 flex items-center gap-1.5 bg-white">
              {(
                [
                  { id: 'all', am: 'ሁሉም', en: 'All' },
                  { id: 'payments', am: 'ክፍያ እና ቅጣት', en: 'Payments & Penalty' },
                  { id: 'edir', am: 'የዕድር መልዕክቶች', en: 'Edir Notices' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilter(f.id)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-lg cursor-pointer transition-colors ${
                    filter === f.id
                      ? 'bg-[#064E3B] text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {getText(lang, f.am, f.en)}
                </button>
              ))}
            </div>

            {/* Feed Items */}
            <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
              {filteredFeed.length === 0 ? (
                <div className="p-8 text-center space-y-1.5">
                  <Bell className="w-7 h-7 text-slate-300 mx-auto" />
                  <p className="text-xs font-semibold text-slate-500">
                    {getText(
                      lang,
                      'በዚህ ክፍል ምንም አዲስ ማሳወቂያ የለም።',
                      'No notifications in this category.'
                    )}
                  </p>
                </div>
              ) : (
                filteredFeed.map((item) => (
                  <div
                    key={item.id}
                    className={`p-4 transition-colors ${
                      item.read
                        ? 'bg-white hover:bg-slate-50'
                        : item.priority === 'urgent'
                        ? 'bg-red-50/50 hover:bg-red-50/80'
                        : 'bg-amber-50/50 hover:bg-amber-50/80'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5">{getCategoryIcon(item)}</div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-bold text-[#064E3B] leading-snug">
                            {getText(lang, item.titleAm, item.titleEn)}
                          </p>
                          {!item.read && (
                            <span className="w-2 h-2 rounded-full bg-[#D97706] shrink-0" />
                          )}
                        </div>
                        <p className="text-[11px] text-slate-700 leading-relaxed">
                          {getText(lang, item.bodyAm, item.bodyEn)}
                        </p>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] font-mono text-slate-400">
                            {item.createdBy} · {item.createdAt}
                          </span>
                          <div className="flex items-center gap-2">
                            {!item.read && (
                              <button
                                type="button"
                                onClick={() => onMarkRead(item.id, item.isSynthetic)}
                                className="text-[10px] font-bold text-slate-500 hover:text-[#064E3B] cursor-pointer"
                              >
                                {getText(lang, 'ተነቧል', 'Mark read')}
                              </button>
                            )}
                            {item.actionTab && onNavigateAction && (
                              <button
                                type="button"
                                onClick={() => {
                                  onMarkRead(item.id, item.isSynthetic);
                                  onNavigateAction(item.actionTab);
                                  setOpen(false);
                                }}
                                className="px-2 py-0.5 bg-[#064E3B] hover:bg-[#047857] text-white text-[10px] font-bold rounded cursor-pointer"
                              >
                                {getText(lang, 'ክፈት', 'Open')}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
