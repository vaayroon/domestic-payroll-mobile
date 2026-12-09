/**
 * `useSalaryHistory` (S4): lists an employee's salary periods, records a
 * change with its effective date, and removes a dated period. Identifiers are
 * placeholders; the amounts are the feature's own (CLAUDE.md §6).
 */

import { act, create } from 'react-test-renderer';

import { RepositoryProvider, type Repositories } from '@/core';
import { InMemorySalaryPeriodRepository } from '@/core/testing/fakes';
import type { EmployeeRepository, EmployerRepository, PayrollRunRepository, SalaryPeriod, SalaryPeriodRepository, SettingsRepository } from '@/types';
import { cents } from '@/types/money';

import { useSalaryHistory, type UseSalaryHistoryResult } from './useSalaryHistory';

function notImplemented(method: string): () => never {
  return () => {
    throw new Error(`not implemented in this test fake: ${method}`);
  };
}

const unused = {
  employers: { list: notImplemented('list'), getById: notImplemented('getById'), create: notImplemented('create'), update: notImplemented('update'), remove: notImplemented('remove') } as EmployerRepository,
  employees: { list: notImplemented('list'), getById: notImplemented('getById'), create: notImplemented('create'), update: notImplemented('update'), remove: notImplemented('remove') } as unknown as EmployeeRepository,
  payrollRuns: { listByEmployee: notImplemented('listByEmployee'), getByPeriod: notImplemented('getByPeriod'), create: notImplemented('create'), remove: notImplemented('remove') } as PayrollRunRepository,
  settings: { get: notImplemented('get'), set: notImplemented('set') } as SettingsRepository,
};

const EMPLOYEE_ID = 'employee-fake-1';
const initial: SalaryPeriod = { id: 'p0', employeeId: EMPLOYEE_ID, effectiveFrom: null, baseGrossCents: cents(122100), jornada: null, weeklyMinutes: null, createdAt: 0 };

async function render(salaryPeriods: SalaryPeriodRepository) {
  const repositories: Repositories = { ...unused, salaryPeriods };
  let latest!: UseSalaryHistoryResult;
  function Harness() {
    latest = useSalaryHistory(EMPLOYEE_ID);
    return null;
  }
  await act(async () => {
    create(
      <RepositoryProvider repositories={repositories}>
        <Harness />
      </RepositoryProvider>,
    );
  });
  return {
    get current() {
      return latest;
    },
  };
}

describe('useSalaryHistory (S4)', () => {
  it('lists the periods, initial first', async () => {
    const harness = await render(new InMemorySalaryPeriodRepository([initial]));

    expect(harness.current.loading).toBe(false);
    expect(harness.current.periods.map((period) => period.effectiveFrom)).toEqual([null]);
  });

  it('records the December change and keeps the earlier period (history is kept)', async () => {
    const repository = new InMemorySalaryPeriodRepository([initial]);
    const harness = await render(repository);

    await act(async () => {
      harness.current.setField('effectiveFrom', '2026-12-01');
      harness.current.setField('baseGross', '661,71');
      harness.current.setField('jornada', 'PARCIAL');
      harness.current.setField('weeklyHours', '20');
    });
    let success = false;
    await act(async () => {
      success = await harness.current.submit();
    });

    expect(success).toBe(true);
    expect(await repository.listByEmployee(EMPLOYEE_ID)).toMatchObject([
      { effectiveFrom: null, baseGrossCents: 122100 },
      { effectiveFrom: '2026-12-01', baseGrossCents: 66171, jornada: 'PARCIAL', weeklyMinutes: 1200 },
    ]);
    expect(harness.current.periods).toHaveLength(2);
    // The form is cleared for the next change.
    expect(harness.current.values).toEqual({ effectiveFrom: '', baseGross: '', jornada: '', weeklyHours: '' });
  });

  it('does not save an invalid change and shows why', async () => {
    const repository = new InMemorySalaryPeriodRepository([initial]);
    const createSpy = jest.spyOn(repository, 'create');
    const harness = await render(repository);

    let success = true;
    await act(async () => {
      success = await harness.current.submit();
    });

    expect(success).toBe(false);
    expect(createSpy).not.toHaveBeenCalled();
    expect(harness.current.errors).toEqual({ effectiveFrom: 'invalid_date', baseGross: 'empty' });
  });

  it('refuses a second period on the same date', async () => {
    const dated: SalaryPeriod = { ...initial, id: 'p1', effectiveFrom: '2026-12-01', baseGrossCents: cents(66171) };
    const harness = await render(new InMemorySalaryPeriodRepository([initial, dated]));

    await act(async () => {
      harness.current.setField('effectiveFrom', '2026-12-01');
      harness.current.setField('baseGross', '700');
    });
    await act(async () => {
      await harness.current.submit();
    });

    expect(harness.current.errors).toEqual({ effectiveFrom: 'duplicate' });
  });

  it('removes a dated period', async () => {
    const dated: SalaryPeriod = { ...initial, id: 'p1', effectiveFrom: '2026-12-01', baseGrossCents: cents(66171) };
    const repository = new InMemorySalaryPeriodRepository([initial, dated]);
    const harness = await render(repository);

    await act(async () => {
      await harness.current.remove('p1');
    });

    expect((await repository.listByEmployee(EMPLOYEE_ID)).map((period) => period.id)).toEqual(['p0']);
    expect(harness.current.periods.map((period) => period.id)).toEqual(['p0']);
  });

  it('reports a failed load and a failed save as codes with the technical detail', async () => {
    const failing: SalaryPeriodRepository = {
      listByEmployee: async () => {
        throw new Error('disk I/O error');
      },
      create: async () => {
        throw new Error('disk full');
      },
      remove: notImplemented('remove'),
    };
    const harness = await render(failing);

    expect(harness.current.loadError).toEqual({ code: 'read_failed', detail: 'disk I/O error' });

    await act(async () => {
      harness.current.setField('effectiveFrom', '2026-12-01');
      harness.current.setField('baseGross', '661,71');
    });
    let success = true;
    await act(async () => {
      success = await harness.current.submit();
    });
    expect(success).toBe(false);
    expect(harness.current.saveError).toEqual({ code: 'save_failed', detail: 'disk full' });
  });
});
