/**
 * Concrete `EmployeeRepository` adapter — the only place that turns Drizzle
 * query results into `Employee` domain objects (via `mappers.ts`). Never
 * imported outside `services/db/`; wired in through `core/RepositoryProvider`.
 */

import { eq, sql } from 'drizzle-orm';

import type { Employee, EmployeeRepository, NewEmployee } from '@/types';

import type { AppDatabase } from './client';
import { employeeInsertFromNew, employeeRowToDomain } from './mappers';
import { employees, salaryPeriods } from './schema';

export class EmployeeRepositoryDrizzle implements EmployeeRepository {
  constructor(
    private readonly db: AppDatabase,
    private readonly generateId: () => string,
  ) {}

  async list(employerId: string): Promise<Employee[]> {
    const rows = await this.db.select().from(employees).where(eq(employees.employerId, employerId)).all();
    return rows.map(employeeRowToDomain);
  }

  async getById(id: string): Promise<Employee | null> {
    const row = await this.db.select().from(employees).where(eq(employees.id, id)).get();
    return row ? employeeRowToDomain(row) : null;
  }

  async create(input: NewEmployee): Promise<Employee> {
    const insertRow = employeeInsertFromNew(input, this.generateId());
    const [row] = await this.db.insert(employees).values(insertRow).returning();
    if (!row) {
      throw new Error('EmployeeRepositoryDrizzle.create: insert returned no row');
    }
    return employeeRowToDomain(row);
  }

  async update(id: string, patch: Partial<NewEmployee>): Promise<Employee> {
    if (patch.baseGrossCents !== undefined) {
      // A salary edit CORRECTS the latest period; the mirror trigger then
      // updates `employees.base_gross_cents`. Writing the mirror directly would
      // let it disagree with the history.
      await this.db
        .update(salaryPeriods)
        .set({ baseGrossCents: patch.baseGrossCents })
        .where(
          eq(
            salaryPeriods.id,
            sql`(select ${salaryPeriods.id} from ${salaryPeriods} where ${salaryPeriods.employeeId} = ${id} order by coalesce(${salaryPeriods.effectiveFrom}, '') desc limit 1)`,
          ),
        );
    }

    const changes = {
      ...(patch.employerId !== undefined ? { employerId: patch.employerId } : {}),
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.nif !== undefined ? { nif: patch.nif } : {}),
      ...(patch.naf !== undefined ? { naf: patch.naf } : {}),
      ...(patch.active !== undefined ? { active: patch.active } : {}),
      ...(patch.altaDate !== undefined ? { altaDate: patch.altaDate } : {}),
      ...(patch.bajaDate !== undefined ? { bajaDate: patch.bajaDate } : {}),
      ...(patch.contractType !== undefined ? { contractType: patch.contractType } : {}),
      // `null` is a real value here (it clears the field); only `undefined` means "leave it alone".
      ...(patch.grupoCotizacion !== undefined ? { grupoCotizacion: patch.grupoCotizacion } : {}),
      ...(patch.receiptEncryptionEnabled !== undefined
        ? { receiptEncryptionEnabled: patch.receiptEncryptionEnabled }
        : {}),
      // Same rule as grupoCotizacion: `null` clears the override, `undefined` leaves it alone.
      ...(patch.receiptPasswordOverride !== undefined
        ? { receiptPasswordOverride: patch.receiptPasswordOverride }
        : {}),
      // Same rule again: `null` goes back to inheriting the general setting.
      ...(patch.receiptFileNameFormat !== undefined
        ? { receiptFileNameFormat: patch.receiptFileNameFormat }
        : {}),
    };

    // A patch that only corrects the salary has nothing left to set here.
    const [row] =
      Object.keys(changes).length === 0
        ? await this.db.select().from(employees).where(eq(employees.id, id)).all()
        : await this.db.update(employees).set(changes).where(eq(employees.id, id)).returning();
    if (!row) {
      throw new Error(`EmployeeRepositoryDrizzle.update: no employee found for id "${id}"`);
    }
    return employeeRowToDomain(row);
  }

  async remove(id: string): Promise<void> {
    await this.db.delete(employees).where(eq(employees.id, id));
  }
}
