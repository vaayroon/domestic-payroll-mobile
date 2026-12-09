/**
 * Concrete `SalaryPeriodRepository` adapter. Each method is ONE statement: the
 * triggers of migration 0012 keep `employees.base_gross_cents` equal to the
 * latest period and protect the initial period, so no application transaction
 * is needed (the expo-sqlite driver's transactions are synchronous anyway).
 */

import { and, asc, eq, isNotNull, sql } from 'drizzle-orm';

import type { NewSalaryPeriod, SalaryPeriod, SalaryPeriodRepository } from '@/types';

import type { AppDatabase } from './client';
import { salaryPeriodInsertFromNew, salaryPeriodRowToDomain } from './mappers';
import { salaryPeriods } from './schema';

export class SalaryPeriodRepositoryDrizzle implements SalaryPeriodRepository {
  constructor(
    private readonly db: AppDatabase,
    private readonly generateId: () => string,
    private readonly now: () => number,
  ) {}

  async listByEmployee(employeeId: string): Promise<SalaryPeriod[]> {
    const rows = await this.db
      .select()
      .from(salaryPeriods)
      .where(eq(salaryPeriods.employeeId, employeeId))
      // The initial period (NULL) sorts first, then the changes by date.
      .orderBy(asc(sql`coalesce(${salaryPeriods.effectiveFrom}, '')`))
      .all();
    return rows.map(salaryPeriodRowToDomain);
  }

  async create(input: NewSalaryPeriod): Promise<SalaryPeriod> {
    const [row] = await this.db
      .insert(salaryPeriods)
      .values(salaryPeriodInsertFromNew(input, this.generateId(), this.now()))
      .returning();
    if (!row) {
      throw new Error('SalaryPeriodRepositoryDrizzle.create: insert returned no row');
    }
    return salaryPeriodRowToDomain(row);
  }

  async remove(id: string): Promise<void> {
    // The `isNotNull` filter makes removing the initial period a no-op here;
    // the trigger `salary_periods_keep_initial` refuses it at the database too.
    await this.db.delete(salaryPeriods).where(and(eq(salaryPeriods.id, id), isNotNull(salaryPeriods.effectiveFrom)));
  }
}
