/*
 * Made-up sample history used by the tests: three years of irregular
 * transfers, older ones with no company recorded, newer ones through one or
 * both companies, including two transfers on the same day.
 * (Not real data.)
 */

export const SAMPLE_CONFIG = {
  startDate: '2024-01-01',
  openingBalanceCents: 0,
  currency: 'USD',
  salarySchedule: [{ fromMonth: '2024-01', amountCents: 80000 }],
};

// [date, smartOffice $, classSolution $, not recorded $, note]
const ROWS = [
  ['2024-02-20', 0, 0, 1600, 'January + February 2024'],
  ['2024-04-10', 0, 0, 800, 'March 2024'],
  ['2024-06-30', 0, 0, 1200, 'April 2024 + $400 May 2024'],
  ['2024-09-15', 0, 0, 1000, '$400 May 2024 + $600 June 2024'],
  ['2024-12-24', 0, 0, 2000, '$200 June 2024 + July + August + $200 September 2024'],
  ['2025-03-05', 900, 0, 0, '$600 September + $300 October 2024'],
  ['2025-03-05', 0, 300, 0, '$300 October 2024'],
  ['2025-07-01', 1000, 500, 0, '$200 October + November + $500 December 2024'],
  ['2025-10-12', 0, 600, 0, '$300 December 2024 + $300 January 2025'],
  ['2026-02-02', 1000, 0, 0, '$500 January + $500 February 2025'],
  ['2026-06-18', 700, 0, 0, '$300 February + $400 March 2025'],
  ['2026-06-18', 0, 500, 0, '$400 March + $100 April 2025'],
];

export function samplePayments() {
  return ROWS.map(([date, so, cs, un, notes], i) => {
    const n = String(i + 1).padStart(2, '0');
    const at = `${date}T12:00:${n}.000Z`;
    return {
      id: `sample-${n}`,
      date,
      totalCents: (so + cs + un) * 100,
      smartOfficeCents: so * 100,
      classSolutionCents: cs * 100,
      unspecifiedCents: un * 100,
      reference: '',
      notes,
      createdAt: at,
      updatedAt: at,
    };
  });
}

/** The sample as a backup file the app can restore. */
export function sampleBackup(exportedAt = '2026-12-27T00:00:00.000Z') {
  return {
    format: 'salary-tracker-backup',
    version: 1,
    exportedAt,
    data: {
      config: { ...SAMPLE_CONFIG, createdAt: exportedAt, updatedAt: exportedAt },
      payments: samplePayments(),
      adjustments: [],
      audit: [],
    },
  };
}
