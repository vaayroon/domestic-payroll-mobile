/**
 * In-memory `SettingsRepository` fake for unit tests. Real `expo-sqlite`
 * cannot run under `jest-expo` headless, so hooks are exercised against this
 * fake through `RepositoryProvider` instead. Mirrors the private fake
 * duplicated per-test-file elsewhere (e.g. `useReminderSettings.test.tsx`) --
 * this shared copy is new to this slice; existing duplicates are left as-is
 * (out of scope, unrelated churn).
 */

import type { AppSetting, NewSalaryPeriod, SalaryPeriod, SalaryPeriodRepository, SettingsRepository } from '@/types';

export class InMemorySettingsRepository implements SettingsRepository {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<AppSetting> {
    this.store.set(key, value);
    return { key, value };
  }
}

let nextSalaryPeriodId = 0;

/**
 * In-memory `SalaryPeriodRepository`. Standalone on purpose: the mirror onto
 * `Employee.baseGrossCents` and the initial-period rules are database
 * behaviour, covered against real SQLite in `services/db`. An employee with no
 * seeded period lists as `[]`, which consumers treat as "the employee's salary
 * is the initial period".
 */
export class InMemorySalaryPeriodRepository implements SalaryPeriodRepository {
  private readonly rows: SalaryPeriod[];

  constructor(seed: SalaryPeriod[] = []) {
    this.rows = [...seed];
  }

  async listByEmployee(employeeId: string): Promise<SalaryPeriod[]> {
    return this.rows
      .filter((row) => row.employeeId === employeeId)
      .sort((a, b) => (a.effectiveFrom ?? '').localeCompare(b.effectiveFrom ?? ''));
  }

  async create(input: NewSalaryPeriod): Promise<SalaryPeriod> {
    if (this.rows.some((row) => row.employeeId === input.employeeId && row.effectiveFrom === input.effectiveFrom)) {
      throw new Error('InMemorySalaryPeriodRepository.create: UNIQUE constraint failed');
    }
    const period: SalaryPeriod = {
      id: `salary-period-fake-${(nextSalaryPeriodId += 1)}`,
      employeeId: input.employeeId,
      effectiveFrom: input.effectiveFrom,
      baseGrossCents: input.baseGrossCents,
      jornada: input.jornada ?? null,
      weeklyMinutes: input.weeklyMinutes ?? null,
      createdAt: Date.now(),
    };
    this.rows.push(period);
    return period;
  }

  async remove(id: string): Promise<void> {
    const index = this.rows.findIndex((row) => row.id === id && row.effectiveFrom !== null);
    if (index !== -1) {
      this.rows.splice(index, 1);
    }
  }
}
