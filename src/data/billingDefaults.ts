import { ContributionTargets, MonthlyRatePeriod } from '../types';

export const DEFAULT_CONTRIBUTION_TARGETS: ContributionTargets = {
  foundingFee: 1000,
  tentFee: 3000,
  chairFee: 1300,
};

export const DEFAULT_RATE_TIMELINE: MonthlyRatePeriod[] = [
  {
    id: 'rate-2017',
    labelAm: 'ታህሳስ 2017 – ነሀሴ 2017 (100 ብር/ወር)',
    labelEn: 'Tahsas 2017 – Nehase 2017 (100 ETB/mo)',
    startMonthKey: 'EC-2017-04',
    endMonthKey: 'EC-2017-12',
    monthlyRate: 100,
  },
  {
    id: 'rate-2018',
    labelAm: 'መስከረም 2018 ጀምሮ (200 ብር/ወር)',
    labelEn: 'Meskerem 2018 onwards (200 ETB/mo)',
    startMonthKey: 'EC-2018-01',
    monthlyRate: 200,
  },
];

export const DEFAULT_EC_ACTIVE_MONTHS: string[] = [
  // Tahsas 2017 - Nehase 2017 (9 months @ 100 ETB = 900 ETB)
  'EC-2017-04',
  'EC-2017-05',
  'EC-2017-06',
  'EC-2017-07',
  'EC-2017-08',
  'EC-2017-09',
  'EC-2017-10',
  'EC-2017-11',
  'EC-2017-12',
  // Meskerem 2018 - Nehase 2018 (12 months @ 200 ETB = 2,400 ETB)
  'EC-2018-01',
  'EC-2018-02',
  'EC-2018-03',
  'EC-2018-04',
  'EC-2018-05',
  'EC-2018-06',
  'EC-2018-07',
  'EC-2018-08',
  'EC-2018-09',
  'EC-2018-10',
  'EC-2018-11',
  'EC-2018-12',
  // Meskerem 2019 - Hidar 2019 (3 months @ 200 ETB = 600 ETB)
  'EC-2019-01',
  'EC-2019-02',
  'EC-2019-03',
];
