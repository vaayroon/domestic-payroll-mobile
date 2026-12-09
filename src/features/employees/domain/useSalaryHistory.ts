/**
 * An employee's salary history (S4): the periods in force over time, a form to
 * record a change with its effective date, and removal of a dated period. The
 * initial period (no date) is created with the employee and cannot be removed;
 * its amount is edited from the employee form.
 *
 * Errors are codes; the screen maps them with `t`. A changed salary only
 * affects payroll runs computed afterwards: saved runs are never recalculated.
 */

import { useCallback, useEffect, useState } from 'react';

import { useSalaryPeriodRepository } from '@/core';
import type { SalaryPeriod } from '@/types';

import { validateSalaryChange, type SalaryChangeErrors, type SalaryChangeInput } from './validateSalaryChange';

export type SalaryHistoryLoadError = { readonly code: 'read_failed'; readonly detail: string };
export type SalaryHistorySaveError = { readonly code: 'save_failed' | 'remove_failed'; readonly detail: string };

export interface UseSalaryHistoryResult {
  /** Oldest first: the initial period, then each change by date. */
  readonly periods: readonly SalaryPeriod[];
  readonly loading: boolean;
  readonly loadError: SalaryHistoryLoadError | null;
  readonly values: SalaryChangeInput;
  readonly errors: SalaryChangeErrors;
  readonly setField: <K extends keyof SalaryChangeInput>(field: K, value: SalaryChangeInput[K]) => void;
  readonly saving: boolean;
  readonly saveError: SalaryHistorySaveError | null;
  /** Records the change; resolves `true` once it is saved and the list reloaded. */
  readonly submit: () => Promise<boolean>;
  /** Removes a dated period. The initial period is never removed. */
  readonly remove: (periodId: string) => Promise<void>;
}

const EMPTY_FORM: SalaryChangeInput = { effectiveFrom: '', baseGross: '', jornada: '', weeklyHours: '' };

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

export function useSalaryHistory(employeeId: string): UseSalaryHistoryResult {
  const repository = useSalaryPeriodRepository();

  const [periods, setPeriods] = useState<readonly SalaryPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<SalaryHistoryLoadError | null>(null);
  const [values, setValues] = useState<SalaryChangeInput>(EMPTY_FORM);
  const [errors, setErrors] = useState<SalaryChangeErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<SalaryHistorySaveError | null>(null);

  const reload = useCallback(async () => {
    try {
      setPeriods(await repository.listByEmployee(employeeId));
      setLoadError(null);
    } catch (caught) {
      setLoadError({ code: 'read_failed', detail: messageOf(caught) });
    }
  }, [repository, employeeId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    repository
      .listByEmployee(employeeId)
      .then((stored) => {
        if (cancelled) return;
        setPeriods(stored);
        setLoadError(null);
      })
      .catch((caught: unknown) => {
        if (!cancelled) setLoadError({ code: 'read_failed', detail: messageOf(caught) });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [repository, employeeId]);

  const setField = useCallback(<K extends keyof SalaryChangeInput>(field: K, value: SalaryChangeInput[K]) => {
    setValues((previous) => ({ ...previous, [field]: value }));
  }, []);

  const submit = async (): Promise<boolean> => {
    setSaveError(null);
    const existingDates = periods.flatMap((period) => (period.effectiveFrom === null ? [] : [period.effectiveFrom]));
    const result = validateSalaryChange(values, employeeId, existingDates);
    if (!result.ok) {
      setErrors(result.errors);
      return false;
    }
    setErrors({});
    setSaving(true);
    try {
      await repository.create(result.value);
      setValues(EMPTY_FORM);
      await reload();
      return true;
    } catch (caught) {
      setSaveError({ code: 'save_failed', detail: messageOf(caught) });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const remove = async (periodId: string): Promise<void> => {
    setSaveError(null);
    try {
      await repository.remove(periodId);
      await reload();
    } catch (caught) {
      setSaveError({ code: 'remove_failed', detail: messageOf(caught) });
    }
  };

  return { periods, loading, loadError, values, errors, setField, saving, saveError, submit, remove };
}
