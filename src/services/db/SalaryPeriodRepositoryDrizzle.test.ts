import type { DatabaseSync } from 'node:sqlite';

import { cents } from '@/types/money';

import { EmployeeRepositoryDrizzle } from './EmployeeRepositoryDrizzle';
import { SalaryPeriodRepositoryDrizzle } from './SalaryPeriodRepositoryDrizzle';
import { drizzleOver, openMigratedDatabase } from './testing/migratedSqlite';

/**
 * The adapters against a real migrated SQLite database (see
 * `testing/migratedSqlite.ts`). Identifiers and names are placeholders
 * (CLAUDE.md §6); the amounts are the real salaries of the feature.
 */

function setUp() {
  const raw: DatabaseSync = openMigratedDatabase();
  raw.prepare("INSERT INTO employers (id, name, created_at) VALUES ('employer-1', 'Empleador Ejemplo', 0)").run();
  const db = drizzleOver(raw);
  let nextId = 0;
  const generateId = () => {
    nextId += 1;
    return `id-${nextId}`;
  };
  const employees = new EmployeeRepositoryDrizzle(db, generateId);
  const periods = new SalaryPeriodRepositoryDrizzle(db, generateId, () => 1_765_000_000_000);
  return { raw, employees, periods };
}

async function createEmployee(employees: EmployeeRepositoryDrizzle) {
  return employees.create({
    employerId: 'employer-1',
    name: 'Empleada Ejemplo',
    baseGrossCents: cents(122100),
    altaDate: '2026-07-23',
  });
}

describe('SalaryPeriodRepositoryDrizzle', () => {
  it('a new employee starts with one initial period holding the salary it was created with', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);

    const history = await periods.listByEmployee(employee.id);

    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({ employeeId: employee.id, effectiveFrom: null, baseGrossCents: 122100 });
  });

  it('records a dated change with its jornada, keeps the history in date order and moves the mirror', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);

    const created = await periods.create({
      employeeId: employee.id,
      effectiveFrom: '2026-12-01',
      baseGrossCents: cents(66171),
      jornada: 'PARCIAL',
      weeklyMinutes: 1200,
    });

    expect(created).toEqual({
      id: created.id,
      employeeId: employee.id,
      effectiveFrom: '2026-12-01',
      baseGrossCents: 66171,
      jornada: 'PARCIAL',
      weeklyMinutes: 1200,
      createdAt: 1_765_000_000_000,
    });
    expect((await periods.listByEmployee(employee.id)).map((period) => [period.effectiveFrom, period.baseGrossCents])).toEqual([
      [null, 122100],
      ['2026-12-01', 66171],
    ]);
    expect((await employees.getById(employee.id))?.baseGrossCents).toBe(66171);
  });

  it('rejects a second change on the same date', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);
    await periods.create({ employeeId: employee.id, effectiveFrom: '2026-12-01', baseGrossCents: cents(66171) });

    await expect(
      periods.create({ employeeId: employee.id, effectiveFrom: '2026-12-01', baseGrossCents: cents(1) }),
    ).rejects.toMatchObject({ cause: expect.objectContaining({ message: expect.stringContaining('UNIQUE') }) });
  });

  it('removing a change restores the previous salary; removing the initial period does nothing', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);
    const change = await periods.create({ employeeId: employee.id, effectiveFrom: '2026-12-01', baseGrossCents: cents(66171) });
    const [initial] = await periods.listByEmployee(employee.id);

    await periods.remove(change.id);
    await periods.remove(initial?.id ?? '');

    expect((await periods.listByEmployee(employee.id)).map((period) => period.baseGrossCents)).toEqual([122100]);
    expect((await employees.getById(employee.id))?.baseGrossCents).toBe(122100);
  });
});

describe('EmployeeRepositoryDrizzle.update with a salary', () => {
  it('corrects the latest period instead of writing the mirror, and leaves earlier periods alone', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);
    await periods.create({ employeeId: employee.id, effectiveFrom: '2026-12-01', baseGrossCents: cents(66000) });

    const updated = await employees.update(employee.id, { baseGrossCents: cents(66171) });

    expect(updated.baseGrossCents).toBe(66171);
    expect((await periods.listByEmployee(employee.id)).map((period) => period.baseGrossCents)).toEqual([122100, 66171]);
  });

  it('applies the other fields of the same patch as before', async () => {
    const { employees } = setUp();
    const employee = await createEmployee(employees);

    const updated = await employees.update(employee.id, { baseGrossCents: cents(130000), name: 'Empleada Cambiada' });

    expect(updated).toMatchObject({ baseGrossCents: 130000, name: 'Empleada Cambiada', altaDate: '2026-07-23' });
  });

  it('a patch without a salary does not touch the periods', async () => {
    const { employees, periods } = setUp();
    const employee = await createEmployee(employees);

    await employees.update(employee.id, { name: 'Empleada Cambiada' });

    expect((await periods.listByEmployee(employee.id)).map((period) => period.baseGrossCents)).toEqual([122100]);
  });
});
