/**
 * Pure payroll calculation engine (CLAUDE.md §3, §5).
 *
 * NO I/O, NO `Date.now()`, NO other system-time read anywhere in this module.
 * Every temporal value (period year/month, alta/baja dates) arrives as an
 * explicit argument; the screen layer is responsible for supplying "today"
 * when it needs one. This is what keeps `calculatePayrollRun` deterministic
 * and unit-testable without a clock.
 *
 * Day counting: `daysInMonth(year, month)` returns the real number of days in
 * that month (28-31), leap years included. It bounds the run month --
 * `clipIntervalToMonth` clamps the interval against it and, when the interval
 * overlaps the month, derives `prorated` from it -- but it is never a devengo
 * divisor (see "SS decoupled proration" below). What a DAY-proration ratio
 * divides BY depends on the path and is documented at each site: /30 for the
 * run-month salary and SS proration, /180 for the PRORATE pagas extra, and the
 * real semester length for the INCLUDE_IN_MONTH pagas extra. All ISO date
 * parsing goes through `Date.UTC` on the individual year/month/day parts --
 * never `new Date(str)` (which is local-timezone-dependent) and never a
 * relative "now".
 *
 * Semester-accrual convention (see design ADR-1 / decision #674): the pagas
 * extra (June and December) are legally accrued over a natural half-year --
 * January 1 to June 30 for the June payment, July 1 to December 31 for the
 * December payment -- rather than over the run month itself. `semesterBounds`
 * and `daysWorkedInInterval` express that accrual window and the calendar-day
 * overlap of the employment interval with it, independent of the run month's
 * own day-count.
 *
 * Rounding discipline (money.ts §4): every amount is rounded at most once,
 * via `multiplyByRatio`. `calculatePayrollRun` never re-rounds a value that
 * already went through `multiplyByRatio`; `netCents` is an exact
 * `subtractCents` of two already-rounded amounts.
 *
 * SS decoupled proration (design ADR-4 / spec "ss-contribution"): the worker
 * SS cuota is no longer a manually-entered `fullMonthSsCents` prorated by the
 * SAME ratio as salary -- it is COMPUTED by `computeWorkerSsFromBase` (see
 * `ssContribution.ts`) from the base of the salary in force (see
 * `resolveRunBaseCotizacion`), the run's injected
 * `RatesConfig`, and `contractType`, and prorated by its own
 * `daysWorked/SS_DIVISOR` (always /30, per TGSS mechanics) ratio. Salary
 * devengo proration (see `SALARY_DEVENGO_DIVISOR` below) now uses the SAME
 * /30 mes-comercial ratio -- the real calendar `daysInMonth` (28-31) is NEVER
 * a devengo divisor for either salary or SS, though it does bound the run
 * month and feed the `prorated` flag.
 * `SALARY_DEVENGO_DIVISOR` and `SS_DIVISOR` are numerically equal by design
 * (guarded by a drift-lock test) but remain distinct named constants because
 * they rest on different legal bases -- see `SALARY_DEVENGO_DIVISOR`'s
 * doc-comment.
 *
 * Employer figure: the same run also yields the employer's cuota efectiva
 * (`PayrollResult.employerTotalEfectivoCents`), computed from the base the
 * worker cuota resolved. It is not part of the net; it exists to be persisted
 * as the run's employer anchor.
 */

import { type Cents, addCents, cents, multiplyByRatio, subtractCents } from '@/types/money';

import {
  computeEmployerSsFromBase,
  computeWorkerSsFromBase,
  resolveBaseCotizacionForGross,
  SS_DIVISOR,
  type ContractType,
  type RatesConfig,
} from './ssContribution';

/**
 * Divisor for the salary devengo proration: /30, the "mes comercial"
 * convention. The PRORATE pagas extra uses it too, as the /30 factor inside
 * its /(6 x 30) ratio. This is a LABOR-law basis, distinct from
 * `SS_DIVISOR`'s TGSS/contribution-base basis, even though the two are
 * numerically equal:
 * - The Tribunal Supremo's daily-rate floor (STS 25/11/2019, salario
 *   anual/365) sets a per-day minimum; /30 (e.g. base 1.221,00 -> 40,70
 *   €/día) meets that floor, while /31 (39,39 €/día) under-pays it on a
 *   31-day month.
 * - It matches the gestoría "mes comercial" convention used to draft the
 *   recibo (every month treated as 30 days for devengo purposes).
 * - It keeps the recibo internally coherent: the salary daily basis aligns
 *   with the SS contribution-base daily basis (both /30), so the two never
 *   silently diverge on the same document.
 *
 * This is NOT a reuse of `SS_DIVISOR` -- see the drift-lock test in
 * `engine.test.ts` (`SALARY_DEVENGO_DIVISOR === SS_DIVISOR`) for why the
 * numeric equality is asserted rather than assumed.
 */
export const SALARY_DEVENGO_DIVISOR = 30;

/** How the two annual pagas extra (bonus payments) are folded into a run. */
export type ExtraPayMode = 'INCLUDE_IN_MONTH' | 'PRORATE' | 'EXCLUDE';

/**
 * One salary of the employee's history, as the engine needs it: the monthly
 * base gross in force from `effectiveFrom` until the day before the next
 * period. `effectiveFrom: null` marks the initial salary. The FIRST period (by
 * date, the initial one first) also covers every day before its own date.
 */
export interface SalaryPeriodInput {
  readonly effectiveFrom: string | null;
  readonly baseGrossCents: Cents;
}

/**
 * One stretch of an accrual paid at one salary: `amountCents` is
 * `baseGrossCents x days / divisor`, rounded once. Surfaced so the receipt can
 * show how an amount that spans a salary change was built.
 */
export interface SalarySegment {
  readonly startIso: string;
  readonly endIso: string;
  readonly days: number;
  readonly divisor: number;
  readonly baseGrossCents: Cents;
  readonly amountCents: Cents;
}

/** Every value `calculatePayrollRun` needs -- nothing is read from a clock or a store. */
export interface PayrollInput {
  /**
   * The employee's salary history (S5): at least one period. Every salary
   * figure of the run is computed per stretch of dates, each with the salary
   * in force on those dates (contract annex: "cada paga se devenga en
   * proporción al salario vigente en cada periodo de su devengo").
   */
  readonly salaryPeriods: readonly SalaryPeriodInput[];
  /** The run period year's resolved SS rates/tramo table (design ADR-2: `year_not_loaded` is handled at the form-hook boundary, never here). */
  readonly ratesConfig: RatesConfig;
  /** Selects the worker's desempleo rate (6,40% INDEFINIDO / 6,45% TEMPORAL). */
  readonly contractType: ContractType;
  /** Calendar year of the run, e.g. 2026. */
  readonly periodYear: number;
  /** Calendar month of the run, 1-12. */
  readonly periodMonth: number;
  /** ISO `'YYYY-MM-DD'` hire date, or `null` if employed since before the period. */
  readonly altaDate: string | null;
  /** ISO `'YYYY-MM-DD'` termination date, or `null` if still employed after the period. */
  readonly bajaDate: string | null;
  readonly extraPayMode: ExtraPayMode;
  /**
   * Optional per-run period date range (ISO `'YYYY-MM-DD'`), edited/confirmed
   * on the run form. When either bound is present, it takes precedence over
   * `altaDate`/`bajaDate` for the run-month's effective period
   * (`resolveRunMonthPeriod`), which drives the salary, the SS cuota AND the
   * PRORATE pagas extra alike. Only the INCLUDE_IN_MONTH semester accrual keeps
   * using `altaDate`/`bajaDate` regardless, since a per-month range cannot
   * express a 6-month accrual window. `null`/absent on both falls back to
   * `resolveEffectivePeriod(altaDate, bajaDate)`.
   */
  readonly periodStartDate?: string | null;
  readonly periodEndDate?: string | null;
}

/** The run month resolved against the employment interval, in calendar days. */
export interface EffectivePeriod {
  /** First day of the month actually worked, 1..daysInMonth (clamped by alta). */
  readonly startDay: number;
  /** Last day of the month actually worked, 0..daysInMonth (clamped by baja; 0 = no overlap). */
  readonly endDay: number;
  /** Exact count of calendar days worked inside the period. */
  readonly daysWorked: number;
  /** Actual number of days in `periodMonth` (28-31). */
  readonly daysInMonth: number;
  /** Whether alta/baja clip the calendar month at all. */
  readonly prorated: boolean;
}

/** The fully computed result of one payroll run. */
export interface PayrollResult {
  /** Prorated base gross plus any pagas extra component. */
  readonly grossCents: Cents;
  /** Prorated Social Security deduction. */
  readonly ssDeductionCents: Cents;
  /** `grossCents - ssDeductionCents`, exact (no further rounding). */
  readonly netCents: Cents;
  /** Derived from `EffectivePeriod.prorated` -- never an input. */
  readonly prorated: boolean;
  /** The pagas extra component included in `grossCents`, if any. */
  readonly extraCents: Cents;
  readonly daysWorked: number;
  readonly daysInMonth: number;
  /**
   * The base de cotización this run was computed from, surfaced so the caller
   * can persist it as the run's anchor. It is the SAME value the worker cuota
   * `ssDeductionCents` above was computed from (`resolveRunBaseCotizacion`,
   * resolved once), so the anchor cannot disagree with the cuota it produced.
   */
  readonly baseCotizacionCents: Cents;
  /** Echo of the input contract type, which fixes the desempleo rate, for the caller to persist alongside the base. */
  readonly contractType: ContractType;
  /**
   * The employer's cuota efectiva for this run, surfaced so the caller can
   * persist it as the run's third anchor.
   *
   * This is the only EMPLOYER-SIDE figure here. It is computed here rather
   * than in the run form so that it can read the base the worker cuota
   * ALREADY used: the employer anchor and the worker cuota are then the
   * same period on the same base, with no second base resolution between them.
   * The form would instead have to re-derive the SS days normalization
   * (`prorated ? daysWorked : SS_DIVISOR`) that lives below, adding a third
   * copy of it to the two this codebase already has (here and
   * `resolveSsDaysWorked` in the receipt).
   */
  readonly employerTotalEfectivoCents: Cents;
  /** The run-month salary, one segment per salary in force (empty when no day was worked). Sums to `grossCents - extraCents`. */
  readonly salarySegments: readonly SalarySegment[];
  /** The pagas extra component, one segment per salary in force over its accrual window. Sums to `extraCents`. */
  readonly extraSegments: readonly SalarySegment[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Actual number of days in `month` (1-based) of `year`.
 *
 * `Date.UTC(year, month, 0)` is "the last day of the previous month" when fed
 * a 1-based `month` value, which is exactly "the last day of `month`" here
 * because `month` is already 1-based (so `month` in `Date.UTC` terms is the
 * *next* month, 0-indexed). Leap years fall out automatically.
 */
export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Parses an ISO `'YYYY-MM-DD'` string into a UTC-midnight epoch (ms). Assumes a valid, already-validated string. */
function isoToUtcEpoch(iso: string): number {
  const parts = iso.split('-');
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  return Date.UTC(year, month - 1, day);
}

/** Formats a UTC-midnight epoch as ISO `'YYYY-MM-DD'`. */
function utcEpochToIso(epoch: number): string {
  return new Date(epoch).toISOString().slice(0, 10);
}

/** ISO date of `day` in `year`-`month` (1-based). */
function isoOfDay(year: number, month: number, day: number): string {
  return utcEpochToIso(Date.UTC(year, month - 1, day));
}

/** Inclusive calendar-day count of `[startIso..endIso]`. */
function calendarDays(startIso: string, endIso: string): number {
  return Math.round((isoToUtcEpoch(endIso) - isoToUtcEpoch(startIso)) / DAY_MS) + 1;
}

/** A stretch of dates and the salary in force on all of it. */
interface SalaryStretch {
  readonly startIso: string;
  readonly endIso: string;
  readonly baseGrossCents: Cents;
}

/**
 * Splits `[startIso..endIso]` into stretches, one per salary period in force,
 * in date order. The first period covers everything before its own date, so the
 * whole interval is always covered. Throws on an empty history: there is no
 * salary to pay, and inventing one would be wrong.
 */
export function splitBySalaryPeriods(periods: readonly SalaryPeriodInput[], startIso: string, endIso: string): SalaryStretch[] {
  if (periods.length === 0) {
    throw new RangeError('splitBySalaryPeriods: an employee needs at least one salary period');
  }
  const sorted = [...periods].sort((a, b) => (a.effectiveFrom ?? '').localeCompare(b.effectiveFrom ?? ''));
  const startEpoch = isoToUtcEpoch(startIso);
  const endEpoch = isoToUtcEpoch(endIso);
  const stretches: SalaryStretch[] = [];

  sorted.forEach((period, index) => {
    const next = sorted[index + 1];
    const fromEpoch = index === 0 || period.effectiveFrom === null ? startEpoch : Math.max(isoToUtcEpoch(period.effectiveFrom), startEpoch);
    const untilEpoch = next?.effectiveFrom ? Math.min(isoToUtcEpoch(next.effectiveFrom) - DAY_MS, endEpoch) : endEpoch;
    if (fromEpoch <= untilEpoch) {
      stretches.push({ startIso: utcEpochToIso(fromEpoch), endIso: utcEpochToIso(untilEpoch), baseGrossCents: period.baseGrossCents });
    }
  });
  return stretches;
}

/**
 * Days each run-month stretch counts toward a /30 devengo.
 *
 * A genuinely partial month counts real calendar days, as before. A fully
 * worked month counts commercial days so it always adds up to 30: day 31
 * counts nothing, and the stretch that reaches the month's last day runs to
 * day 30 (so February's stretches also add up to 30). With one stretch this is
 * exactly the previous normalisation (a full month = 30).
 */
function runMonthStretchDays(stretch: SalaryStretch, effective: EffectivePeriod): number {
  if (effective.prorated) {
    return calendarDays(stretch.startIso, stretch.endIso);
  }
  const startDay = Number(stretch.startIso.slice(8, 10));
  const endDay = Number(stretch.endIso.slice(8, 10));
  const commercialEnd = endDay === effective.daysInMonth ? SALARY_DEVENGO_DIVISOR : Math.min(endDay, SALARY_DEVENGO_DIVISOR);
  return Math.max(0, commercialEnd - startDay + 1);
}

/** The run month's stretches with their devengo days. Empty when no day was worked. */
function runMonthStretches(input: PayrollInput, effective: EffectivePeriod): { stretch: SalaryStretch; days: number }[] {
  if (effective.daysWorked === 0) {
    return [];
  }
  const startIso = isoOfDay(input.periodYear, input.periodMonth, effective.startDay);
  const endIso = isoOfDay(input.periodYear, input.periodMonth, effective.endDay);
  return splitBySalaryPeriods(input.salaryPeriods, startIso, endIso).map((stretch) => ({
    stretch,
    days: runMonthStretchDays(stretch, effective),
  }));
}

function toSegment(stretch: SalaryStretch, days: number, divisor: number): SalarySegment {
  return { ...stretch, days, divisor, amountCents: multiplyByRatio(stretch.baseGrossCents, days, divisor) };
}

function sumSegments(segments: readonly SalarySegment[]): Cents {
  return segments.reduce((total, segment) => addCents(total, segment.amountCents), cents(0));
}

/**
 * Shared clip-to-month math: resolves how much of calendar month
 * `year`-`month` overlaps interval `[startIso?..endIso?]`. `null` on either
 * side means "unbounded" on that side. This is the SINGLE source of the
 * interval∩month day-count logic -- `resolveEffectivePeriod` (alta/baja) and
 * `resolveEffectivePeriodFromRange` (persisted period range) both delegate
 * here rather than duplicating it. An inverted interval (`startIso` after
 * `endIso`) degrades gracefully to the same "no overlap" result as an
 * interval that falls entirely outside the month -- callers that must reject
 * an inverted range as a validation error (e.g. the run form, spec Scenario
 * 9) do so BEFORE calling this function; this function itself never throws.
 */
function clipIntervalToMonth(
  year: number,
  month: number,
  startIso: string | null,
  endIso: string | null,
): EffectivePeriod {
  const totalDays = daysInMonth(year, month);
  const periodStartEpoch = Date.UTC(year, month - 1, 1);
  const periodEndEpoch = Date.UTC(year, month - 1, totalDays);

  const startEpoch = startIso === null ? null : isoToUtcEpoch(startIso);
  const endEpoch = endIso === null ? null : isoToUtcEpoch(endIso);

  const effectiveStartEpoch = startEpoch === null ? periodStartEpoch : Math.max(startEpoch, periodStartEpoch);
  const effectiveEndEpoch = endEpoch === null ? periodEndEpoch : Math.min(endEpoch, periodEndEpoch);

  if (effectiveEndEpoch < effectiveStartEpoch) {
    // No overlap at all (interval after period end, before period start, or inverted).
    return { startDay: 1, endDay: 0, daysWorked: 0, daysInMonth: totalDays, prorated: true };
  }

  const startDay = Math.round((effectiveStartEpoch - periodStartEpoch) / DAY_MS) + 1;
  const endDay = Math.round((effectiveEndEpoch - periodStartEpoch) / DAY_MS) + 1;
  const daysWorked = endDay - startDay + 1;
  const prorated = startDay > 1 || endDay < totalDays;

  return { startDay, endDay, daysWorked, daysInMonth: totalDays, prorated };
}

/**
 * Resolves how much of calendar month `year`-`month` was actually worked,
 * given an employment interval `[altaDate?..bajaDate?]`. `null` on either
 * side means "unbounded" on that side (employed before/after the period).
 * Thin delegate over `clipIntervalToMonth` -- kept as its own named export
 * since alta/baja remain the canonical employee-fact prefill source.
 */
export function resolveEffectivePeriod(
  year: number,
  month: number,
  alta: string | null,
  baja: string | null,
): EffectivePeriod {
  return clipIntervalToMonth(year, month, alta, baja);
}

/**
 * Resolves how much of calendar month `year`-`month` overlaps a persisted
 * per-run `[periodStartDate?..periodEndDate?]` range (spec
 * "payroll-run-period-range", design D1). Delegates to the SAME
 * `clipIntervalToMonth` helper as `resolveEffectivePeriod` -- no duplicated
 * day-count logic. Callers (e.g. `calculatePayrollRun`) choose between this
 * and `resolveEffectivePeriod` based on whether a range was supplied; both
 * remain pure with no clock reads.
 */
export function resolveEffectivePeriodFromRange(
  year: number,
  month: number,
  periodStartDate: string | null,
  periodEndDate: string | null,
): EffectivePeriod {
  return clipIntervalToMonth(year, month, periodStartDate, periodEndDate);
}

/**
 * The run month's effective period for `input`: the explicit per-run range
 * when either bound is present, otherwise alta/baja. The ONE place that
 * precedence is decided, so every run-month figure -- salary, SS cuota and the
 * PRORATE pagas extra -- counts the same days. Two sites deciding it
 * independently is how an explicit range once prorated the salary but not the
 * pagas extra.
 */
export function resolveRunMonthPeriod(input: PayrollInput): EffectivePeriod {
  const { periodYear, periodMonth, altaDate, bajaDate, periodStartDate, periodEndDate } = input;

  const hasExplicitRange = (periodStartDate ?? periodEndDate ?? null) !== null;
  return hasExplicitRange
    ? resolveEffectivePeriodFromRange(periodYear, periodMonth, periodStartDate ?? null, periodEndDate ?? null)
    : resolveEffectivePeriod(periodYear, periodMonth, altaDate, bajaDate);
}

/** Prorates `fullAmount` by `daysWorked / days`, rounded exactly once (money.ts §4). */
export function proratedAmount(fullAmount: Cents, daysWorked: number, days: number): Cents {
  return multiplyByRatio(fullAmount, daysWorked, days);
}

/**
 * The natural half-year (semester) over which a given month's pagas extra
 * accrues: months 1-6 accrue over H1 (Jan 1 - Jun 30), months 7-12 over H2
 * (Jul 1 - Dec 31). December's end bound is deliberately `Dec 31`, not
 * `Dec 30` -- H2 always has 184 calendar days (92 + 30 + 31 + 31), never 183.
 */
export function semesterBounds(year: number, month: number): { readonly startIso: string; readonly endIso: string; readonly which: 'H1' | 'H2' } {
  if (month >= 1 && month <= 6) {
    return { startIso: `${year}-01-01`, endIso: `${year}-06-30`, which: 'H1' };
  }
  return { startIso: `${year}-07-01`, endIso: `${year}-12-31`, which: 'H2' };
}

/**
 * Calendar-day overlap of the employment interval `[altaDate?..bajaDate?]`
 * with `[startIso..endIso]`, inclusive on both ends. `null` altaDate means
 * "unbounded below" (employed since before `startIso`); `null` bajaDate
 * means "unbounded above". Never negative; 0 when there is no overlap.
 */
export function daysWorkedInInterval(altaDate: string | null, bajaDate: string | null, startIso: string, endIso: string): number {
  const startEpoch = isoToUtcEpoch(startIso);
  const endEpoch = isoToUtcEpoch(endIso);

  const altaEpoch = altaDate === null ? null : isoToUtcEpoch(altaDate);
  const bajaEpoch = bajaDate === null ? null : isoToUtcEpoch(bajaDate);

  const overlapStart = altaEpoch === null ? startEpoch : Math.max(altaEpoch, startEpoch);
  const overlapEnd = bajaEpoch === null ? endEpoch : Math.min(bajaEpoch, endEpoch);

  if (overlapEnd < overlapStart) {
    return 0;
  }
  return Math.round((overlapEnd - overlapStart) / DAY_MS) + 1;
}

/**
 * The pagas extra component for one run, as segments, dispatching on
 * `extraPayMode` (design ADR-1 / decision #674). Each segment is one salary in
 * force over part of the accrual window, rounded once; the component is their
 * exact sum (S5: "La paga extra se reparte por días naturales del semestre,
 * cada tramo con su salario").
 * - `EXCLUDE` -- no segment.
 * - `PRORATE` -- each month accrues `baseGross/6`: per run-month stretch,
 *   `baseGross x days / (6 x 30)`, with the same days as the salary (see
 *   `runMonthStretchDays`), so a full month at one salary is exactly `base/6`.
 * - `INCLUDE_IN_MONTH` -- paid as a lump ONLY in June or December over the
 *   accrual semester actually worked (alta/baja), split by salary period in
 *   calendar days, each over the semester's real length (181/184).
 */
export function resolveExtraPaySegments(input: PayrollInput): SalarySegment[] {
  const { periodYear, periodMonth, altaDate, bajaDate, extraPayMode } = input;

  if (extraPayMode === 'EXCLUDE') {
    return [];
  }

  if (extraPayMode === 'PRORATE') {
    return runMonthStretches(input, resolveRunMonthPeriod(input)).map(({ stretch, days }) =>
      toSegment(stretch, days, 6 * SALARY_DEVENGO_DIVISOR),
    );
  }

  // INCLUDE_IN_MONTH: lump only in the accrual-settlement months.
  if (periodMonth !== 6 && periodMonth !== 12) {
    return [];
  }

  const { startIso, endIso } = semesterBounds(periodYear, periodMonth);
  const semesterTotalDays = calendarDays(startIso, endIso);
  const workedStart = altaDate !== null && altaDate > startIso ? altaDate : startIso;
  const workedEnd = bajaDate !== null && bajaDate < endIso ? bajaDate : endIso;
  if (workedEnd < workedStart) {
    return [];
  }
  return splitBySalaryPeriods(input.salaryPeriods, workedStart, workedEnd).map((stretch) =>
    toSegment(stretch, calendarDays(stretch.startIso, stretch.endIso), semesterTotalDays),
  );
}

/** The pagas extra component for one run: the exact sum of `resolveExtraPaySegments`. */
export function resolveExtraPayCents(input: PayrollInput): Cents {
  return sumSegments(resolveExtraPaySegments(input));
}

/**
 * The run's base de cotización (S5: "La Seguridad Social del mes usa el
 * salario vigente"): the tramo-table base of the salary in force.
 *
 * When a salary change falls inside the run month, the base is split by days
 * between the two tramo-table bases: `sum(base_i x days_i) / sum(days_i)`,
 * rounded once, with the same devengo days as the salary. This is an
 * ASSUMPTION pending confirmation with the TGSS; the real case changes on day
 * 1, where only one salary is in force and the rule does not apply. A blended
 * base may not be any tramo's value, so the receipt's remuneración/prorrata
 * split of such a base is not meaningful either.
 *
 * With no day worked, the salary in force on the month's first day is used:
 * the cuota is zero anyway, but the run still gets a base to persist.
 */
function resolveRunBaseCotizacion(
  input: PayrollInput,
  stretches: readonly { stretch: SalaryStretch; days: number }[],
): Cents {
  const { ratesConfig, periodYear, periodMonth } = input;
  const [only] = stretches;
  if (stretches.length === 0 || only === undefined) {
    const firstDay = isoOfDay(periodYear, periodMonth, 1);
    const [inForce] = splitBySalaryPeriods(input.salaryPeriods, firstDay, firstDay);
    return resolveBaseCotizacionForGross(ratesConfig, (inForce ?? { baseGrossCents: cents(0) }).baseGrossCents);
  }
  if (stretches.length === 1) {
    return resolveBaseCotizacionForGross(ratesConfig, only.stretch.baseGrossCents);
  }
  const totalDays = stretches.reduce((total, { days }) => total + days, 0);
  const weighted = stretches.reduce(
    (total, { stretch, days }) => total + resolveBaseCotizacionForGross(ratesConfig, stretch.baseGrossCents) * days,
    0,
  );
  return multiplyByRatio(cents(weighted), 1, totalDays);
}

/**
 * Thin orchestrator: resolves the effective run-month period, prorates base
 * gross by the /30 mes-comercial devengo ratio, computes the worker SS cuota
 * via its own /30 ratio, adds the pagas extra component, and derives the net
 * via one exact subtraction. It also computes the employer's cuota efectiva
 * from the same resolved base; that figure never enters the net.
 *
 * Devengo days-worked normalization (salary AND SS share the same pattern,
 * spec "SS proration decoupled from salary proration" + this change's spec):
 * when the run month is fully worked (`effective.prorated === false`), the
 * days-worked figure is normalized to the divisor itself (30) -- NOT the
 * real `daysInMonth` (28-31) -- so a full month in a 31-day month never
 * overshoots a 31/30 ratio (spec "Full month: divisor is 30/30 ->
 * full-month amount unchanged", any month length). Only a GENUINELY partial
 * period (`prorated === true`) uses the real calendar `daysWorked` count as
 * the numerator, for both salary and SS (spec "Partial July" worked
 * example: 9 días feeds BOTH the salary /30 and the SS /30 ratios with the
 * identical numerator AND denominator -- they share the same ratio on
 * partial months, not just the same numerator). The real calendar
 * `daysInMonth` (28-31) is returned as `PayrollResult.daysInMonth` for the
 * caller to persist, and bounds the month in `clipIntervalToMonth`, but never
 * again acts as a devengo divisor.
 *
 * Zero-days-worked safety (design ADR-2 / spec "Zero-Days-Worked Safety"):
 * when the run month has zero overlapping days,
 * `grossCents`/`ssDeductionCents`/`employerTotalEfectivoCents` safely resolve
 * to zero (never `NaN`/throw) -- but the `INCLUDE_IN_MONTH`
 * semester extra is NOT forced to zero, because it accrues independently of
 * the run month's own day-count.
 */
export function calculatePayrollRun(input: PayrollInput): PayrollResult {
  const { ratesConfig, contractType } = input;

  const effective = resolveRunMonthPeriod(input);

  const stretches = runMonthStretches(input, effective);
  const salarySegments = stretches.map(({ stretch, days }) => toSegment(stretch, days, SALARY_DEVENGO_DIVISOR));
  const proratedBaseCents = sumSegments(salarySegments);

  const ssDaysWorked = effective.prorated ? effective.daysWorked : SS_DIVISOR;
  const baseCotizacionCents = resolveRunBaseCotizacion(input, stretches);
  const workerSs = computeWorkerSsFromBase(ratesConfig, baseCotizacionCents, ssDaysWorked, contractType);
  const ssDeductionCents = workerSs.proratedWorkerSsCents;
  // The employer anchor reads the same base as the worker cuota: one base per run.
  const employerSs = computeEmployerSsFromBase(ratesConfig, baseCotizacionCents, ssDaysWorked, contractType);
  const extraSegments = resolveExtraPaySegments(input);
  const extraCents = sumSegments(extraSegments);

  const grossCents = addCents(proratedBaseCents, extraCents);
  const netCents = subtractCents(grossCents, ssDeductionCents);

  return {
    grossCents,
    ssDeductionCents,
    netCents,
    prorated: effective.prorated,
    extraCents,
    daysWorked: effective.daysWorked,
    daysInMonth: effective.daysInMonth,
    baseCotizacionCents,
    contractType,
    employerTotalEfectivoCents: employerSs.totalEfectivoCents,
    salarySegments,
    extraSegments,
  };
}
