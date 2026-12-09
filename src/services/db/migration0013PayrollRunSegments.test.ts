import { applyMigrations, openMigratedDatabase } from './testing/migratedSqlite';

/**
 * Migration 0013 (per-run segments) against a real SQLite database. Saved
 * runs must not change (S7): the new column starts NULL on every one of them.
 * Every identifier and name below is an obvious placeholder (CLAUDE.md §6).
 */

const LAST_BEFORE_0013 = 12;

describe('migration 0013: payroll_runs.segments_json', () => {
  it('leaves every saved run byte-identical and adds the column as NULL', () => {
    const db = openMigratedDatabase(LAST_BEFORE_0013);
    db.prepare("INSERT INTO employers (id, name, created_at) VALUES ('employer-1', 'Empleador Ejemplo', 0)").run();
    db.prepare("INSERT INTO employees (id, employer_id, name, base_gross_cents) VALUES ('employee-1', 'employer-1', 'Empleada Ejemplo', 122100)").run();
    db.prepare(
      `INSERT INTO payroll_runs (id, employee_id, period_year, period_month, gross_cents, ss_deduction_cents, net_cents, extra_cents, days_worked, days_in_month, base_cotizacion_cents, contract_type, employer_total_efectivo_cents, created_at)
       VALUES ('run-11', 'employee-1', 2026, 11, 122100, 9117, 112983, 0, 30, 30, 142450, 'INDEFINIDO', 31723, 1)`,
    ).run();
    const before = db.prepare('SELECT * FROM payroll_runs').all();

    applyMigrations(db, LAST_BEFORE_0013 + 1, LAST_BEFORE_0013 + 1);

    const after = db.prepare('SELECT * FROM payroll_runs').all();
    expect(after).toEqual(before.map((row) => ({ ...row, segments_json: null })));
  });
});
