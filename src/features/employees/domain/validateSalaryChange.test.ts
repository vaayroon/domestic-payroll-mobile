import { cents } from '@/types/money';

import { validateSalaryChange, type SalaryChangeInput } from './validateSalaryChange';

// Amounts are the ones the feature is about; identifiers are placeholders (CLAUDE.md §6).

const valid: SalaryChangeInput = { effectiveFrom: '2026-12-01', baseGross: '661,71', jornada: 'PARCIAL', weeklyHours: '20' };

describe('validateSalaryChange (S4)', () => {
  it('turns the form into a salary period: date, cents, jornada and weekly minutes', () => {
    expect(validateSalaryChange(valid, 'employee-1', [])).toEqual({
      ok: true,
      value: { employeeId: 'employee-1', effectiveFrom: '2026-12-01', baseGrossCents: cents(66171), jornada: 'PARCIAL', weeklyMinutes: 1200 },
    });
  });

  it('jornada and hours are optional', () => {
    expect(validateSalaryChange({ ...valid, jornada: '', weeklyHours: '  ' }, 'employee-1', [])).toEqual({
      ok: true,
      value: { employeeId: 'employee-1', effectiveFrom: '2026-12-01', baseGrossCents: cents(66171), jornada: null, weeklyMinutes: null },
    });
  });

  it('accepts hours with a decimal comma', () => {
    const result = validateSalaryChange({ ...valid, weeklyHours: '22,5' }, 'employee-1', []);
    expect(result.ok && result.value.weeklyMinutes).toBe(1350);
  });

  it.each([
    ['an empty date', { effectiveFrom: '' }, { effectiveFrom: 'invalid_date' }],
    ['an impossible date', { effectiveFrom: '2026-02-30' }, { effectiveFrom: 'invalid_date' }],
    ['an empty salary', { baseGross: '' }, { baseGross: 'empty' }],
    ['a zero salary', { baseGross: '0' }, { baseGross: 'not_positive' }],
    ['hours that are not a number', { weeklyHours: 'veinte' }, { weeklyHours: 'invalid' }],
    ['zero hours', { weeklyHours: '0' }, { weeklyHours: 'invalid' }],
    ['more hours than a week has', { weeklyHours: '169' }, { weeklyHours: 'invalid' }],
  ])('rejects %s', (_label, patch, errors) => {
    expect(validateSalaryChange({ ...valid, ...patch }, 'employee-1', [])).toEqual({ ok: false, errors });
  });

  it('rejects a date that already starts another period of the employee', () => {
    expect(validateSalaryChange(valid, 'employee-1', ['2026-12-01'])).toEqual({ ok: false, errors: { effectiveFrom: 'duplicate' } });
  });
});
