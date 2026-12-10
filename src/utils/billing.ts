import {
  BillingConfig,
  ContributionLedger,
  ContributionStatus,
  EdirState,
  MemberRecord,
  MonthlyRatePeriod,
} from '../types';
import {
  DEFAULT_CONTRIBUTION_TARGETS,
  DEFAULT_EC_ACTIVE_MONTHS,
  DEFAULT_RATE_TIMELINE,
} from '../data/billingDefaults';
import {
  EthiopianDate,
  getCurrentEthiopianDate,
  isEcMonthPenalizable,
} from './ethiopianCalendar';

export interface CategoryBreakdown {
  target: number;
  paid: number;
  remaining: number;
  credit: number; // Overpayment amount if paid > target
  status: ContributionStatus;
}

export interface MonthlyItemBreakdown {
  monthKey: string;
  rate: number;
  paid: number;
  remaining: number;
  credit: number;
  status: ContributionStatus;
}

export interface MemberContributionBreakdown {
  founding: CategoryBreakdown;
  tent: CategoryBreakdown;
  chair: CategoryBreakdown;
  monthly2017: CategoryBreakdown & { items: MonthlyItemBreakdown[] };
  monthly2018Plus: CategoryBreakdown & { items: MonthlyItemBreakdown[] };
  monthlyAll: CategoryBreakdown & { items: MonthlyItemBreakdown[] };
  totalTarget: number;
  totalPaid: number;
  totalRemaining: number;
  totalCredit: number;
  overallStatus: ContributionStatus;
}

export function getEffectiveBillingConfig(config: BillingConfig): BillingConfig {
  const hasEcMonths = (config.activeBillingMonths || []).some((m) =>
    /^EC-/i.test(m)
  );
  return {
    ...config,
    penaltyStartMonthKey: config.penaltyStartMonthKey || 'EC-2019-01',
    autoPenaltyEnabled: config.autoPenaltyEnabled ?? true,
    activeBillingMonths: hasEcMonths
      ? config.activeBillingMonths
      : DEFAULT_EC_ACTIVE_MONTHS,
    contributionTargets: {
      foundingFee:
        config.contributionTargets?.foundingFee ??
        DEFAULT_CONTRIBUTION_TARGETS.foundingFee,
      tentFee:
        config.contributionTargets?.tentFee ??
        DEFAULT_CONTRIBUTION_TARGETS.tentFee,
      chairFee:
        config.contributionTargets?.chairFee ??
        DEFAULT_CONTRIBUTION_TARGETS.chairFee,
    },
    rateTimeline:
      config.rateTimeline && config.rateTimeline.length > 0
        ? config.rateTimeline
        : DEFAULT_RATE_TIMELINE,
  };
}

function normalizeMonthComparable(monthKey: string): string {
  return monthKey.replace(/^EC-/i, '').trim();
}

export function compareEcMonthKeys(a: string, b: string): number {
  return normalizeMonthComparable(a).localeCompare(normalizeMonthComparable(b));
}

export function getMonthlyRateForEcMonth(
  monthKey: string,
  config: BillingConfig
): number {
  const eff = getEffectiveBillingConfig(config);
  const timeline: MonthlyRatePeriod[] = [...(eff.rateTimeline || [])].sort(
    (a, b) => compareEcMonthKeys(a.startMonthKey, b.startMonthKey)
  );
  const target = normalizeMonthComparable(monthKey);

  // Match the latest period whose start <= monthKey and (no end or monthKey <= end)
  let matchedRate: number | null = null;
  for (const period of timeline) {
    const start = normalizeMonthComparable(period.startMonthKey);
    const end = period.endMonthKey
      ? normalizeMonthComparable(period.endMonthKey)
      : null;
    if (target >= start && (!end || target <= end)) {
      matchedRate = period.monthlyRate;
    }
  }

  if (matchedRate !== null) return matchedRate;
  if (/^2017-/i.test(target)) return 100;
  return eff.monthlyFee || 200;
}

export function computeCategorySummary(
  paidRaw: number,
  targetRaw: number
): CategoryBreakdown {
  const paid = Math.max(0, Number(paidRaw) || 0);
  const target = Math.max(0, Number(targetRaw) || 0);
  const remaining = Math.max(0, target - paid);
  const credit = Math.max(0, paid - target);
  const status: ContributionStatus =
    paid <= 0 ? 'unpaid' : paid >= target ? 'paid_full' : 'partial';

  return { target, paid, remaining, credit, status };
}

export function getEmptyContributionLedger(): ContributionLedger {
  return {
    foundingPaid: 0,
    tentPaid: 0,
    chairPaid: 0,
    monthlyPayments: {},
  };
}

export function getMemberContributionLedger(
  member: MemberRecord,
  config: BillingConfig
): ContributionLedger {
  const base: ContributionLedger = {
    foundingPaid: Math.max(0, Number(member.contributions?.foundingPaid) || 0),
    tentPaid: Math.max(0, Number(member.contributions?.tentPaid) || 0),
    chairPaid: Math.max(0, Number(member.contributions?.chairPaid) || 0),
    ...(member.contributions?.tentTargetOverride !== undefined
      ? {
          tentTargetOverride: Math.max(
            0,
            Number(member.contributions.tentTargetOverride) || 0
          ),
        }
      : {}),
    ...(member.contributions?.chairTargetOverride !== undefined
      ? {
          chairTargetOverride: Math.max(
            0,
            Number(member.contributions.chairTargetOverride) || 0
          ),
        }
      : {}),
    monthlyPayments: { ...(member.contributions?.monthlyPayments || {}) },
    ...(member.contributions?.lastUpdatedAt
      ? { lastUpdatedAt: member.contributions.lastUpdatedAt }
      : {}),
  };

  // Respect explicit EC-month entries stored in paidMonths if not explicitly set in monthlyPayments
  for (const mKey of member.paidMonths || []) {
    if (/^EC-/i.test(mKey) && base.monthlyPayments[mKey] === undefined) {
      base.monthlyPayments[mKey] = getMonthlyRateForEcMonth(mKey, config);
    }
  }

  return base;
}

export function allocateMonthlyPayments(
  monthKeys: string[],
  config: BillingConfig,
  totalAmount: number,
  existingMap: Record<string, number> = {}
): Record<string, number> {
  const next = { ...existingMap };
  const sortedKeys = [...monthKeys].sort(compareEcMonthKeys);
  let remainingBudget = Math.max(0, Number(totalAmount) || 0);

  for (let i = 0; i < sortedKeys.length; i++) {
    const mKey = sortedKeys[i];
    const rate = getMonthlyRateForEcMonth(mKey, config);
    if (remainingBudget <= 0) {
      next[mKey] = 0;
    } else if (i === sortedKeys.length - 1) {
      // Last month absorbs any overpayment if totalAmount exceeds sum of period targets
      next[mKey] = Math.round(remainingBudget * 100) / 100;
      remainingBudget = 0;
    } else {
      const alloc = Math.min(rate, remainingBudget);
      next[mKey] = Math.round(alloc * 100) / 100;
      remainingBudget = Math.max(0, remainingBudget - alloc);
    }
  }
  return next;
}

export function derivePaidMonthsFromLedger(
  ledger: ContributionLedger,
  config: BillingConfig
): string[] {
  const eff = getEffectiveBillingConfig(config);
  const allKeys = Array.from(
    new Set([
      ...eff.activeBillingMonths,
      ...Object.keys(ledger.monthlyPayments || {}).filter((k) =>
        /^EC-/i.test(k)
      ),
    ])
  );
  return allKeys
    .filter((mKey) => {
      const rate = getMonthlyRateForEcMonth(mKey, eff);
      const paid = Math.max(0, Number(ledger.monthlyPayments?.[mKey]) || 0);
      return paid >= rate;
    })
    .sort(compareEcMonthKeys);
}

export function computeContributionBreakdown(
  member: MemberRecord,
  config: BillingConfig
): MemberContributionBreakdown {
  const eff = getEffectiveBillingConfig(config);
  const ledger = getMemberContributionLedger(member, eff);
  const targets = eff.contributionTargets || DEFAULT_CONTRIBUTION_TARGETS;

  const founding = computeCategorySummary(ledger.foundingPaid, targets.foundingFee);
  const tent = computeCategorySummary(
    ledger.tentPaid,
    ledger.tentTargetOverride ?? targets.tentFee
  );
  const chair = computeCategorySummary(
    ledger.chairPaid,
    ledger.chairTargetOverride ?? targets.chairFee
  );

  const sortedMonths = [...eff.activeBillingMonths].sort(compareEcMonthKeys);
  const activeSet = new Set(sortedMonths);
  const itemsAll: MonthlyItemBreakdown[] = sortedMonths.map((monthKey) => {
    const rate = getMonthlyRateForEcMonth(monthKey, eff);
    const paid = Math.max(0, Number(ledger.monthlyPayments[monthKey]) || 0);
    const cat = computeCategorySummary(paid, rate);
    return {
      monthKey,
      rate,
      paid: cat.paid,
      remaining: cat.remaining,
      credit: cat.credit,
      status: cat.status,
    };
  });

  // Include advance payments recorded for future EC months beyond activeBillingMonths
  let advance2017Paid = 0;
  let advance2018PlusPaid = 0;
  for (const [mKey, rawPaid] of Object.entries(ledger.monthlyPayments || {})) {
    if (!/^EC-/i.test(mKey) || activeSet.has(mKey)) continue;
    const amt = Math.max(0, Number(rawPaid) || 0);
    if (amt <= 0) continue;
    if (/^EC-2017-/i.test(mKey)) {
      advance2017Paid += amt;
    } else {
      advance2018PlusPaid += amt;
    }
  }

  const items2017 = itemsAll.filter((it) => /^EC-2017-/i.test(it.monthKey));
  const items2018Plus = itemsAll.filter((it) => !/^EC-2017-/i.test(it.monthKey));

  const summarizePeriod = (
    items: MonthlyItemBreakdown[],
    advancePaid: number
  ) => {
    const target = items.reduce((s, it) => s + it.rate, 0);
    const activePaid = items.reduce((s, it) => s + it.paid, 0);
    const activeRemaining = items.reduce((s, it) => s + it.remaining, 0);
    const base = computeCategorySummary(activePaid, target);
    const totalPeriodPaid = Math.round((activePaid + advancePaid) * 100) / 100;
    const totalPeriodCredit =
      Math.round((base.credit + advancePaid) * 100) / 100;
    const status: ContributionStatus =
      totalPeriodPaid <= 0
        ? 'unpaid'
        : activeRemaining <= 0
        ? 'paid_full'
        : 'partial';
    return {
      target: base.target,
      paid: totalPeriodPaid,
      remaining: base.remaining,
      credit: totalPeriodCredit,
      status,
      items,
    };
  };

  const monthly2017 = summarizePeriod(items2017, advance2017Paid);
  const monthly2018Plus = summarizePeriod(items2018Plus, advance2018PlusPaid);
  const monthlyAll = summarizePeriod(
    itemsAll,
    advance2017Paid + advance2018PlusPaid
  );

  const totalTarget =
    founding.target + tent.target + chair.target + monthlyAll.target;
  const totalPaid = founding.paid + tent.paid + chair.paid + monthlyAll.paid;
  const totalRemaining =
    founding.remaining + tent.remaining + chair.remaining + monthlyAll.remaining;
  const totalCredit =
    founding.credit + tent.credit + chair.credit + monthlyAll.credit;

  const overallStatus: ContributionStatus =
    totalPaid <= 0
      ? 'unpaid'
      : totalRemaining <= 0
      ? 'paid_full'
      : 'partial';

  return {
    founding,
    tent,
    chair,
    monthly2017,
    monthly2018Plus,
    monthlyAll,
    totalTarget,
    totalPaid,
    totalRemaining,
    totalCredit,
    overallStatus,
  };
}

export function getPayableMonthlyTimeline(
  member: MemberRecord,
  config: BillingConfig,
  monthsAhead = 36,
  referenceDate?: Date
): (MonthlyItemBreakdown & { isFuture: boolean })[] {
  const eff = getEffectiveBillingConfig(config);
  const ledger = getMemberContributionLedger(member, eff);
  const ethToday = getCurrentEthiopianDate(referenceDate);
  const sortedActive = [...eff.activeBillingMonths].sort(compareEcMonthKeys);
  const startKey = sortedActive[0] || 'EC-2017-04';
  const latestActiveKey = sortedActive[sortedActive.length - 1] || startKey;

  const parse = (k: string) => {
    const m = k.replace(/^EC-/i, '').split('-');
    return {
      year: parseInt(m[0], 10) || 2017,
      month: Math.min(12, Math.max(1, parseInt(m[1], 10) || 1)),
    };
  };

  const toIdx = (k: string) => {
    const p = parse(k);
    return p.year * 12 + (p.month - 1);
  };

  const fromIdx = (idx: number) => {
    const year = Math.floor(idx / 12);
    const month = (idx % 12) + 1;
    return `EC-${year}-${String(month).padStart(2, '0')}`;
  };

  const startIdx = Math.min(toIdx(startKey), toIdx('EC-2017-04'));
  const todayIdx = toIdx(ethToday.monthKey);
  const latestActiveIdx = toIdx(latestActiveKey);
  const endIdx = Math.max(todayIdx, latestActiveIdx) + monthsAhead;

  const list: (MonthlyItemBreakdown & { isFuture: boolean })[] = [];
  for (let idx = startIdx; idx <= endIdx; idx++) {
    const monthKey = fromIdx(idx);
    const rate = getMonthlyRateForEcMonth(monthKey, eff);
    const paid = Math.max(0, Number(ledger.monthlyPayments[monthKey]) || 0);
    const cat = computeCategorySummary(paid, rate);
    list.push({
      monthKey,
      rate,
      paid: cat.paid,
      remaining: cat.remaining,
      credit: cat.credit,
      status: cat.status,
      isFuture: idx > latestActiveIdx,
    });
  }
  return list;
}

export interface PenaltyItemDetail {
  monthKey: string;
  rate: number;
  paid: number;
  remaining: number;
  penalty: number;
}

export type StandingTier =
  | 'superstar'
  | 'minor_delay'
  | 'overdue_warning'
  | 'long_overdue'
  | 'pending_approval';

export interface MemberFinancialSummary {
  memberId: string;
  paidMonths: string[];
  overdueMonths: string[]; // Unpaid months in 2019+ where Day 1+ of next Ethiopian month has arrived
  penalizedMonths: string[]; // Alias of overdueMonths for clarity
  delayedMonths: string[]; // All past Ethiopian billing months (< ethToday.monthKey) with remaining > 0
  delayedMonthsCount: number;
  graceUnpaidMonths: string[]; // Unpaid months through Nehase 2018 E.C. (0 ETB penalty)
  currentMonthUnpaid: boolean; // Current Ethiopian month unpaid (not yet penalized until next month Day 1)
  monthlyFeeDue: number;
  autoPenaltyDue: number;
  penaltyPerMonth: number;
  penaltyStartMonthKey: string;
  ethToday: EthiopianDate;
  penaltyBreakdownItems: PenaltyItemDetail[];
  unpaidSpecialContributions: {
    id: string;
    titleAm: string;
    titleEn: string;
    amount: number;
    dueDate: string;
  }[];
  specialDue: number;
  totalDue: number;
  totalPaidEstimated: number;
  totalCredit: number;
  breakdown: MemberContributionBreakdown;
  standingStatus: 'good' | 'overdue' | 'pending_approval';
  standingTier: StandingTier;
}

export function computeMemberFinancials(
  member: MemberRecord,
  state: EdirState,
  referenceDate?: Date
): MemberFinancialSummary {
  const eff = getEffectiveBillingConfig(state.billingConfig);
  const breakdown = computeContributionBreakdown(member, eff);
  const ethToday = getCurrentEthiopianDate(referenceDate);
  const penaltyStartMonthKey = eff.penaltyStartMonthKey || 'EC-2019-01';
  const penaltyEnabled = eff.autoPenaltyEnabled !== false;
  const penaltyPerMonth = Math.max(0, eff.latePenaltyFee || 0);

  if (member.approvalStatus !== 'approved') {
    return {
      memberId: member.id,
      paidMonths: [],
      overdueMonths: [],
      penalizedMonths: [],
      delayedMonths: [],
      delayedMonthsCount: 0,
      graceUnpaidMonths: [],
      currentMonthUnpaid: false,
      monthlyFeeDue: 0,
      autoPenaltyDue: 0,
      penaltyPerMonth,
      penaltyStartMonthKey,
      ethToday,
      penaltyBreakdownItems: [],
      unpaidSpecialContributions: [],
      specialDue: 0,
      totalDue: 0,
      totalPaidEstimated: 0,
      totalCredit: 0,
      breakdown,
      standingStatus: 'pending_approval',
      standingTier: 'pending_approval',
    };
  }

  const paidMonths = breakdown.monthlyAll.items
    .filter((it) => it.status === 'paid_full')
    .map((it) => it.monthKey);

  const unpaidItems = breakdown.monthlyAll.items.filter(
    (it) => it.remaining > 0
  );

  // Past Ethiopian billing months (< current Ethiopian month) that remain unpaid or partial
  const delayedMonths = unpaidItems
    .filter((it) => compareEcMonthKeys(it.monthKey, ethToday.monthKey) < 0)
    .map((it) => it.monthKey);
  const delayedMonthsCount = delayedMonths.length;

  const standingTier: StandingTier =
    delayedMonthsCount === 0
      ? 'superstar'
      : delayedMonthsCount <= 2
      ? 'minor_delay'
      : delayedMonthsCount <= 5
      ? 'overdue_warning'
      : 'long_overdue';

  const rawPenalizedItems = penaltyEnabled
    ? unpaidItems.filter((it) =>
        isEcMonthPenalizable(it.monthKey, ethToday, penaltyStartMonthKey)
      )
    : [];

  // Deduct verified individual or combined penalty_settlement line items per month
  const penaltyEntries: { amount: number; targetMonths?: string[] }[] = [];
  (state.paymentReceipts || []).forEach((r) => {
    if (r.memberId !== member.id || r.status !== 'verified') return;
    if (r.items && r.items.length > 0) {
      r.items.forEach((item) => {
        if (item.paymentType === 'penalty_settlement') {
          penaltyEntries.push({
            amount: Math.max(0, Number(item.amount) || 0),
            targetMonths: item.targetMonths ?? r.targetMonths,
          });
        }
      });
    } else if (r.paymentType === 'penalty_settlement') {
      penaltyEntries.push({
        amount: Math.max(0, Number(r.amount) || 0),
        targetMonths: r.targetMonths,
      });
    }
  });

  const settledPenaltyByMonth: Record<string, number> = {};
  let unallocatedPenaltyCredit = 0;

  for (const r of penaltyEntries) {
    let remAmt = r.amount;
    if (r.targetMonths && r.targetMonths.length > 0) {
      for (const mk of r.targetMonths) {
        if (remAmt <= 0) break;
        const already = settledPenaltyByMonth[mk] || 0;
        const room = Math.max(0, penaltyPerMonth - already);
        const take = Math.min(room, remAmt);
        settledPenaltyByMonth[mk] = already + take;
        remAmt -= take;
      }
      if (remAmt > 0) unallocatedPenaltyCredit += remAmt;
    } else {
      unallocatedPenaltyCredit += remAmt;
    }
  }

  const penaltyBreakdownItems: PenaltyItemDetail[] = [];
  for (const it of rawPenalizedItems) {
    let settled = settledPenaltyByMonth[it.monthKey] || 0;
    if (settled < penaltyPerMonth && unallocatedPenaltyCredit > 0) {
      const extra = Math.min(penaltyPerMonth - settled, unallocatedPenaltyCredit);
      settled += extra;
      unallocatedPenaltyCredit -= extra;
    }
    const netPenalty = Math.max(0, Math.round((penaltyPerMonth - settled) * 100) / 100);
    if (netPenalty > 0) {
      penaltyBreakdownItems.push({
        monthKey: it.monthKey,
        rate: it.rate,
        paid: it.paid,
        remaining: it.remaining,
        penalty: netPenalty,
      });
    }
  }

  const penalizedMonths = penaltyBreakdownItems.map((it) => it.monthKey);
  const graceUnpaidMonths = unpaidItems
    .filter((it) => compareEcMonthKeys(it.monthKey, penaltyStartMonthKey) < 0)
    .map((it) => it.monthKey);

  const currentMonthUnpaid = unpaidItems.some(
    (it) => it.monthKey === ethToday.monthKey
  );

  const monthlyFeeDue = breakdown.monthlyAll.remaining;
  const autoPenaltyDue = penaltyBreakdownItems.reduce(
    (sum, it) => sum + it.penalty,
    0
  );

  const unpaidSpecialContributions = state.specialContributions
    .filter((sc) => !sc.paidMemberIds.includes(member.id))
    .map((sc) => ({
      id: sc.id,
      titleAm: sc.titleAm,
      titleEn: sc.titleEn,
      amount: sc.amount,
      dueDate: sc.dueDate,
    }));

  const specialDue = unpaidSpecialContributions.reduce(
    (acc, sc) => acc + sc.amount,
    0
  );
  const legacyAdj = member.legacyBalanceDueAdjustment || 0;
  const totalDue = Math.max(
    0,
    breakdown.totalRemaining + autoPenaltyDue + specialDue + legacyAdj
  );

  const totalPaidEstimated =
    breakdown.totalPaid + (member.legacyPaidBalance || 0);

  return {
    memberId: member.id,
    paidMonths,
    overdueMonths: penalizedMonths,
    penalizedMonths,
    delayedMonths,
    delayedMonthsCount,
    graceUnpaidMonths,
    currentMonthUnpaid,
    monthlyFeeDue,
    autoPenaltyDue,
    penaltyPerMonth,
    penaltyStartMonthKey,
    ethToday,
    penaltyBreakdownItems,
    unpaidSpecialContributions,
    specialDue,
    totalDue,
    totalPaidEstimated,
    totalCredit: breakdown.totalCredit,
    breakdown,
    standingStatus:
      delayedMonthsCount > 0 || breakdown.totalRemaining > 0 || legacyAdj > 0
        ? 'overdue'
        : 'good',
    standingTier,
  };
}

export interface TreasurySummary {
  totalVerifiedInflow: number;
  verifiedNonLedgerReceiptInflow: number;
  totalBankInflow: number;
  totalLedgerContributionsPaid: number;
  totalDisbursedOutflow: number;
  openingBalance: number;
  systemCalculatedCashBalance: number;
  totalOutstandingReceivables: number;
  totalArrearsPenalties: number;
  totalOverpaymentCredit: number;
  totalAssetValue: number;
}

export function computeTreasurySummary(state: EdirState): TreasurySummary {
  let totalVerifiedInflow = 0;
  let verifiedNonLedgerReceiptInflow = 0;

  (state.paymentReceipts || []).forEach((r) => {
    if (r.status !== 'verified') return;
    const amt = Math.max(0, Number(r.amount) || 0);
    totalVerifiedInflow += amt;
    // Monthly principal, founding, tent, and chair receipts are credited directly
    // into member contribution ledgers upon verification; only penalties and special
    // contributions are outside totalLedgerContributionsPaid.
    if (r.items && r.items.length > 0) {
      r.items.forEach((item) => {
        if (
          item.paymentType === 'penalty_settlement' ||
          item.paymentType === 'special'
        ) {
          verifiedNonLedgerReceiptInflow += Math.max(0, Number(item.amount) || 0);
        }
      });
    } else if (
      r.paymentType === 'penalty_settlement' ||
      r.paymentType === 'special'
    ) {
      verifiedNonLedgerReceiptInflow += amt;
    } else if (r.paymentType === 'monthly') {
      const pen = Math.min(amt, Math.max(0, Number(r.penaltyIncluded) || 0));
      verifiedNonLedgerReceiptInflow += pen;
    }
  });

  const totalDisbursedOutflow = state.disbursements
    .filter((d) => d.status === 'paid')
    .reduce((sum, d) => sum + d.amount, 0);

  let totalOutstandingReceivables = 0;
  let totalArrearsPenalties = 0;
  let totalLedgerContributionsPaid = 0;
  let totalOverpaymentCredit = 0;

  state.members.forEach((m) => {
    const fin = computeMemberFinancials(m, state);
    totalOutstandingReceivables += fin.totalDue;
    totalArrearsPenalties += fin.autoPenaltyDue;
    totalLedgerContributionsPaid += fin.totalPaidEstimated;
    totalOverpaymentCredit += fin.totalCredit;
  });

  const totalBankInflow =
    totalLedgerContributionsPaid + verifiedNonLedgerReceiptInflow;

  const systemCalculatedCashBalance =
    state.billingConfig.openingBalance +
    totalBankInflow -
    totalDisbursedOutflow;

  const totalAssetValue = state.assets.reduce(
    (sum, a) => sum + a.totalQuantity * a.unitValue,
    0
  );

  return {
    totalVerifiedInflow,
    verifiedNonLedgerReceiptInflow,
    totalBankInflow,
    totalLedgerContributionsPaid,
    totalDisbursedOutflow,
    openingBalance: state.billingConfig.openingBalance,
    systemCalculatedCashBalance,
    totalOutstandingReceivables,
    totalArrearsPenalties,
    totalOverpaymentCredit,
    totalAssetValue,
  };
}
