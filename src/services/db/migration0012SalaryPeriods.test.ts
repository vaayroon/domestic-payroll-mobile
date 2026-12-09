import type { DatabaseSync } from 'node:sqlite';

import { applyMigrations, openMigratedDatabase } from './testing/migratedSqlite';

/**
 * Migration 0012 (salary periods) against a real SQLite database. Every
 * identifier and name below is an obvious placeholder (CLAUDE.md §6); the
 * amounts are the ones the feature is about.
 */

const LAST_BEFORE_0012 = 11;

function insertEmployer(db: DatabaseSync): void {
  db.prepare("INSERT INTO employers (id, name, created_at) VALUES ('employer-1', 'Empleador Ejemplo', 0)").run();
}

function insertEmployee(db: DatabaseSync, id: string, baseGrossCents: number, altaDate: string | null = null): void {
  db.prepare('INSERT INTO employees (id, employer_id, name, base_gross_cents, alta_date) VALUES (?, ?, ?, ?, ?)').run(
    id,
    'employer-1',
    `Empleada ${id}`,
    baseGrossCents,
    altaDate,
  );
}

function periodsOf(db: DatabaseSync, employeeId: string) {
  return db
    .prepare(
      "SELECT effective_from AS effectiveFrom, base_gross_cents AS baseGrossCents FROM salary_periods WHERE employee_id = ? ORDER BY COALESCE(effective_from, '')",
    )
    .all(employeeId);
}

function mirrorOf(db: DatabaseSync, employeeId: string): unknown {
  return (db.prepare('SELECT base_gross_cents AS v FROM employees WHERE id = ?').get(employeeId) as { v: number } | undefined)?.v;
}

function insertPeriod(db: DatabaseSync, id: string, employeeId: string, effectiveFrom: string | null, baseGrossCents: number): void {
  db.prepare(
    'INSERT INTO salary_periods (id, employee_id, effective_from, base_gross_cents, created_at) VALUES (?, ?, ?, ?, 0)',
  ).run(id, employeeId, effectiveFrom, baseGrossCents);
}

describe('migration 0012: salary periods', () => {
  describe('backfill of an existing database', () => {
    it('turns each employee current salary into its initial period and leaves employees and payroll runs untouched', () => {
      const db = openMigratedDatabase(LAST_BEFORE_0012);
      insertEmployer(db);
      insertEmployee(db, 'employee-a', 122100, '2026-07-23');
      insertEmployee(db, 'employee-b', 90000);
      db.prepare(
        `INSERT INTO payroll_runs (id, employee_id, period_year, period_month, gross_cents, ss_deduction_cents, net_cents,
           prorated, extra_cents, days_worked, days_in_month, base_cotizacion_cents, contract_type, employer_total_efectivo_cents, created_at)
         VALUES ('run-1', 'employee-a', 2026, 11, 122100, 9117, 112983, 0, 0, 30, 30, 142450, 'INDEFINIDO', 31723, 0)`,
      ).run();
      const employeesBefore = db.prepare('SELECT * FROM employees ORDER BY id').all();
      const runsBefore = db.prepare('SELECT * FROM payroll_runs').all();

      applyMigrations(db, LAST_BEFORE_0012 + 1, LAST_BEFORE_0012 + 1);

      expect(periodsOf(db, 'employee-a')).toEqual([{ effectiveFrom: null, baseGrossCents: 122100 }]);
      expect(periodsOf(db, 'employee-b')).toEqual([{ effectiveFrom: null, baseGrossCents: 90000 }]);
      expect(db.prepare('SELECT * FROM employees ORDER BY id').all()).toEqual(employeesBefore);
      expect(db.prepare('SELECT * FROM payroll_runs').all()).toEqual(runsBefore);
    });

    it('applies cleanly to an empty database', () => {
      const db = openMigratedDatabase();
      expect(db.prepare('SELECT COUNT(*) AS n FROM salary_periods').get()).toEqual({ n: 0 });
    });
  });

  describe('triggers', () => {
    let db: DatabaseSync;

    beforeEach(() => {
      db = openMigratedDatabase();
      insertEmployer(db);
      insertEmployee(db, 'employee-a', 122100, '2026-07-23');
    });

    it('creates the initial period when an employee is inserted', () => {
      expect(periodsOf(db, 'employee-a')).toEqual([{ effectiveFrom: null, baseGrossCents: 122100 }]);
    });

    it('keeps employees.base_gross_cents equal to the latest period: insert, older insert, update, delete', () => {
      insertPeriod(db, 'p-dec', 'employee-a', '2026-12-01', 66171);
      expect(mirrorOf(db, 'employee-a')).toBe(66171);

      insertPeriod(db, 'p-sep', 'employee-a', '2026-09-01', 130000);
      expect(mirrorOf(db, 'employee-a')).toBe(66171);

      db.prepare("UPDATE salary_periods SET base_gross_cents = 70000 WHERE id = 'p-dec'").run();
      expect(mirrorOf(db, 'employee-a')).toBe(70000);

      db.prepare("DELETE FROM salary_periods WHERE id = 'p-dec'").run();
      expect(mirrorOf(db, 'employee-a')).toBe(130000);

      db.prepare("DELETE FROM salary_periods WHERE id = 'p-sep'").run();
      expect(mirrorOf(db, 'employee-a')).toBe(122100);
    });

    it('refuses a second initial period, deleting the initial period, and two periods on the same date', () => {
      expect(() => insertPeriod(db, 'p-x', 'employee-a', null, 1)).toThrow('exactly one initial period');
      expect(() => db.prepare("DELETE FROM salary_periods WHERE employee_id = 'employee-a'").run()).toThrow(
        'the initial period cannot be deleted',
      );
      insertPeriod(db, 'p-dec', 'employee-a', '2026-12-01', 66171);
      expect(() => insertPeriod(db, 'p-dup', 'employee-a', '2026-12-01', 1)).toThrow('UNIQUE');
      expect(() => db.prepare("UPDATE salary_periods SET effective_from = NULL WHERE id = 'p-dec'").run()).toThrow(
        'the initial period cannot be dated',
      );
      expect(periodsOf(db, 'employee-a')).toEqual([
        { effectiveFrom: null, baseGrossCents: 122100 },
        { effectiveFrom: '2026-12-01', baseGrossCents: 66171 },
      ]);
    });

    it('recomputes both mirrors when a period moves to another employee', () => {
      insertEmployee(db, 'employee-b', 90000);
      insertPeriod(db, 'p-dec', 'employee-a', '2026-12-01', 66171);

      db.prepare("UPDATE salary_periods SET employee_id = 'employee-b' WHERE id = 'p-dec'").run();

      expect(mirrorOf(db, 'employee-a')).toBe(122100);
      expect(mirrorOf(db, 'employee-b')).toBe(66171);
    });

    it('deletes the periods with the employee, with PRAGMA foreign_keys off as on the device', () => {
      insertPeriod(db, 'p-dec', 'employee-a', '2026-12-01', 66171);
      expect(db.prepare('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 0 });

      db.prepare("DELETE FROM employees WHERE id = 'employee-a'").run();

      expect(db.prepare('SELECT COUNT(*) AS n FROM salary_periods').get()).toEqual({ n: 0 });
    });
  });
});
