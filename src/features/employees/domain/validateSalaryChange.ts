/**
 * Pure validator for a salary change (S4): the date it takes effect from, the
 * new monthly salary and, optionally, the jornada and weekly hours. No I/O --
 * the caller passes the dates that already start a period of the employee.
 */

import { parseEuroInput, type EuroParseError } from '@/core';
import type { Jornada, NewSalaryPeriod } from '@/types/domain';

import { parseIsoDate } from './validateEmployeeForm';

/** Hours in a week: a physical bound on the input, not a legal limit. */
const MAX_WEEKLY_HOURS = 168;
const HOURS_PATTERN = /^\d+(?:[.,]\d{1,2})?$/;

export interface SalaryChangeInput {
  /** ISO `'YYYY-MM-DD'`. */
  readonly effectiveFrom: string;
  readonly baseGross: string;
  /** `''` means "not recorded". */
  readonly jornada: Jornada | '';
  /** Empty or whitespace-only means "not recorded". */
  readonly weeklyHours: string;
}

export interface SalaryChangeErrors {
  effectiveFrom?: 'invalid_date' | 'duplicate';
  baseGross?: EuroParseError | 'not_positive';
  weeklyHours?: 'invalid';
}

export type ValidateSalaryChangeResult = { ok: true; value: NewSalaryPeriod } | { ok: false; errors: SalaryChangeErrors };

export function validateSalaryChange(
  input: SalaryChangeInput,
  employeeId: string,
  existingEffectiveDates: readonly string[],
): ValidateSalaryChangeResult {
  const errors: SalaryChangeErrors = {};

  const effectiveFrom = input.effectiveFrom.trim();
  if (!parseIsoDate(effectiveFrom).ok) {
    errors.effectiveFrom = 'invalid_date';
  } else if (existingEffectiveDates.includes(effectiveFrom)) {
    errors.effectiveFrom = 'duplicate';
  }

  const parsedBaseGross = parseEuroInput(input.baseGross);
  if (!parsedBaseGross.ok) {
    errors.baseGross = parsedBaseGross.error;
  } else if (parsedBaseGross.value === 0) {
    errors.baseGross = 'not_positive';
  }

  let weeklyMinutes: number | null = null;
  const hours = input.weeklyHours.trim();
  if (hours !== '') {
    const value = HOURS_PATTERN.test(hours) ? Number(hours.replace(',', '.')) : Number.NaN;
    if (!(value > 0 && value <= MAX_WEEKLY_HOURS)) {
      errors.weeklyHours = 'invalid';
    } else {
      weeklyMinutes = Math.round(value * 60);
    }
  }

  if (!parsedBaseGross.ok || Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      employeeId,
      effectiveFrom,
      baseGrossCents: parsedBaseGross.value,
      jornada: input.jornada === '' ? null : input.jornada,
      weeklyMinutes,
    },
  };
}
