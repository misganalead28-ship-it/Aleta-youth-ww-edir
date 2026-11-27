import {
  EdirNotification,
  EdirState,
  Language,
  MemberRecord,
} from '../types';
import { formatETB, formatMonthLabel, getText } from '../i18n';
import { computeMemberFinancials } from './billing';
import { formatEthiopianDate } from './ethiopianCalendar';

const LOCAL_READ_KEY_PREFIX = 'aleta_wondo_read_notifs_v1_';

export interface FeedNotificationItem {
  id: string;
  isSynthetic: boolean;
  category: EdirNotification['category'];
  priority: EdirNotification['priority'];
  titleAm: string;
  titleEn: string;
  bodyAm: string;
  bodyEn: string;
  createdAt: string;
  createdBy: string;
  read: boolean;
  actionTab?: EdirNotification['actionTab'];
}

export function isBrowserPushSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (!isBrowserPushSupported()) return 'unsupported';
  return Notification.permission;
}

export async function requestPushPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (!isBrowserPushSupported()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return Notification.permission;
  }
}

export async function showBrowserPushNotification(
  title: string,
  body: string,
  tag?: string
): Promise<boolean> {
  if (!isBrowserPushSupported() || Notification.permission !== 'granted') {
    return false;
  }

  const options: NotificationOptions = {
    body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: tag || `edir-${Date.now()}`,
  };

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(title, options);
        return true;
      }
    }
  } catch {
    // Fallback to direct Notification constructor below
  }

  try {
    new Notification(title, options);
    return true;
  } catch {
    return false;
  }
}

export function getLocalReadNotifIds(memberId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`${LOCAL_READ_KEY_PREFIX}${memberId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function markLocalNotifRead(memberId: string, notifId: string): void {
  try {
    const cur = getLocalReadNotifIds(memberId);
    cur.add(notifId);
    localStorage.setItem(
      `${LOCAL_READ_KEY_PREFIX}${memberId}`,
      JSON.stringify(Array.from(cur))
    );
  } catch {
    // Ignore storage error
  }
}

export function markAllLocalNotifsRead(
  memberId: string,
  notifIds: string[]
): void {
  try {
    const cur = getLocalReadNotifIds(memberId);
    notifIds.forEach((id) => cur.add(id));
    localStorage.setItem(
      `${LOCAL_READ_KEY_PREFIX}${memberId}`,
      JSON.stringify(Array.from(cur))
    );
  } catch {
    // Ignore storage error
  }
}

export function isNotificationForUser(
  notif: EdirNotification,
  member: MemberRecord
): boolean {
  if (notif.recipientMemberId === member.id) return true;
  if (notif.recipientMemberId === 'all_members') return true;
  if (notif.recipientMemberId === 'all_committee' && member.role !== 'member') {
    return true;
  }
  if (notif.recipientMemberId === member.role) return true;
  return false;
}

export function buildPersonalizedNotificationFeed(
  member: MemberRecord,
  state: EdirState,
  lang: Language
): FeedNotificationItem[] {
  const localReadIds = getLocalReadNotifIds(member.id);
  const fin = computeMemberFinancials(member, state);
  const syntheticAlerts: FeedNotificationItem[] = [];

  if (member.approvalStatus === 'approved') {
    if (fin.penalizedMonths.length > 0 && fin.autoPenaltyDue > 0) {
      const monthNamesAm = fin.penalizedMonths
        .map((m) => formatMonthLabel(m, 'am'))
        .join('፣ ');
      const monthNamesEn = fin.penalizedMonths
        .map((m) => formatMonthLabel(m, 'en'))
        .join(', ');

      syntheticAlerts.push({
        id: `auto-penalty-${member.id}-${fin.ethToday.monthKey}-${fin.penalizedMonths.length}`,
        isSynthetic: true,
        category: 'penalty_alert',
        priority: 'urgent',
        titleAm: `የዘገየ ወርሃዊ ክፍያ ቅጣት (${formatETB(fin.autoPenaltyDue, 'am')})`,
        titleEn: `Overdue Monthly Penalty (${formatETB(fin.autoPenaltyDue, 'en')})`,
        bodyAm: `ዛሬ ${formatEthiopianDate(fin.ethToday, 'am')} ነው። ከመስከረም 2019 ጀምሮ ያልተከፈሉ ${fin.penalizedMonths.length} ወራት (${monthNamesAm}) በመኖራቸው በወር ${fin.penaltyPerMonth} ብር ቅጣት ተሰልቷል። ወሩን በሙሉ ሲከፍሉ ቅጣቱ ወደ 0 ብር ይወርዳል።`,
        bodyEn: `Today is ${formatEthiopianDate(fin.ethToday, 'en')}. ${fin.penalizedMonths.length} unpaid month(s) from Meskerem 2019+ (${monthNamesEn}) accrued ${fin.penaltyPerMonth} ETB/mo penalty. Settling in full clears the penalty to 0 ETB.`,
        createdAt: fin.ethToday.monthKey,
        createdBy: getText(lang, 'ራስ-ሰር የኢትዮጵያ ቀን ስሌት', 'Auto EC Penalty Engine'),
        read: localReadIds.has(
          `auto-penalty-${member.id}-${fin.ethToday.monthKey}-${fin.penalizedMonths.length}`
        ),
        actionTab: 'pay_receipt',
      });
    }

    if (fin.currentMonthUnpaid || fin.breakdown.totalRemaining > 0) {
      const id = `auto-due-${member.id}-${fin.ethToday.monthKey}`;
      syntheticAlerts.push({
        id,
        isSynthetic: true,
        category: 'payment_reminder',
        priority: fin.currentMonthUnpaid ? 'urgent' : 'normal',
        titleAm: fin.currentMonthUnpaid
          ? `የ${fin.ethToday.monthNameAm} ${fin.ethToday.year} ወርሃዊ መዋጮ ማስታወሻ`
          : `ቀሪ የመዋጮ ሂሳብ (${formatETB(fin.breakdown.totalRemaining, 'am')})`,
        titleEn: fin.currentMonthUnpaid
          ? `${fin.ethToday.monthNameEn} ${fin.ethToday.year} Monthly Due Reminder`
          : `Remaining Contribution Balance (${formatETB(fin.breakdown.totalRemaining, 'en')})`,
        bodyAm: fin.currentMonthUnpaid
          ? `የዚህ ወር (${fin.ethToday.monthNameAm} ${fin.ethToday.year}) ወርሃዊ መዋጮ ገና አልተጠናቀቀም። የቀጣዩ ወር ቀን 1 ከመግባቱ በፊት ክፍያዎን በCBE ወይም Coop ያስገቡ (ጠቅላላ ቀሪ: ${formatETB(fin.totalDue, 'am')})።`
          : `ጠቅላላ ቀሪ መዋጮዎ ${formatETB(fin.totalDue, 'am')} ነው። በሙሉ ወይም በከፊል መክፈል ይችላሉ።`,
        bodyEn: fin.currentMonthUnpaid
          ? `Your ${fin.ethToday.monthNameEn} ${fin.ethToday.year} E.C. monthly due is still unpaid. Pay via CBE or Coop before Day 1 of the next month to avoid late penalty (Total due: ${formatETB(fin.totalDue, 'en')}).`
          : `Your remaining contribution balance is ${formatETB(fin.totalDue, 'en')}. Partial or full payment receipts can be uploaded anytime.`,
        createdAt: fin.ethToday.monthKey,
        createdBy: getText(lang, 'የዕድር ክፍያ ማስታወሻ', 'Edir Payment Reminder'),
        read: localReadIds.has(id),
        actionTab: 'pay_receipt',
      });
    }
  }

  const persistedItems: FeedNotificationItem[] = (state.notifications || [])
    .filter((n) => isNotificationForUser(n, member))
    .map((n) => ({
      id: n.id,
      isSynthetic: false,
      category: n.category,
      priority: n.priority,
      titleAm: n.titleAm,
      titleEn: n.titleEn,
      bodyAm: n.bodyAm,
      bodyEn: n.bodyEn,
      createdAt: n.createdAt,
      createdBy: n.createdBy,
      read:
        (n.readByMemberIds || []).includes(member.id) ||
        localReadIds.has(n.id),
      actionTab: n.actionTab,
    }));

  return [...syntheticAlerts, ...persistedItems];
}
