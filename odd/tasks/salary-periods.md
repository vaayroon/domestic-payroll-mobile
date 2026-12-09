# Feature: worker cuota per-component rounding + salary periods with effective date

Objective: match TGSS per-row rounding of the worker cuota (T1), then support salary periods with an effective date so the December 2026 paga extra is accrued per period (T2+).
Branch: `feat/salary-periods`. Delivery: `ask-on-risk`. Test runner: `pnpm test` (jest), plus `pnpm exec tsc --noEmit` and `pnpm lint`.

## Specs

- **S1 (Unit 1, per-component worker rounding).** "La TGSS redondea cada fila de la parte trabajadora por separado y suma las filas ya redondeadas." "Cada fila es una sola llamada a `multiplyByRatio` (base × tipo × días/30) y el total es la suma exacta de las filas, igual que ya hace la parte empleadora (R-B)."
  Official evidence: "Import@ss, base 785,00, INDEFINIDO: CC 4,70 % = 36,90; desempleo 1,55 % = 12,17; MEI 0,15 % = 1,18; total trabajadora 50,25 (la app da 50,24). La parte empleadora efectiva es 174,83 y ya cuadra. La TGSS muestra una cuota total de 225,08 (nominal 297,93)."
- **S2 (Unit 1, receipt rows).** The receipt must not derive the CC row as total minus the other rows ("puede imprimir una fila que no cuadra con su propio tipo"); each printed row is its own rounded row.
- **S3 (Unit 1, regressions).** "base 1.424,50 con el mes completo da 91,17 y 317,23; base 1.424,50 con 9/30 días da trabajadora 27,35 y total TGSS 122,52." "Comprueba que ninguna nómina ya guardada cambia y que el detector de discrepancias (drift) no salta con esas bases." "Actualiza los comentarios de ADR-3 que justifican el redondeo único."
- **S4 (Unit 2, salary periods).** "Registrar los cambios de salario con su fecha de efecto y conservar el histórico. De forma opcional, registrar también la jornada (completa o parcial, y las horas). Hace falta una migración de BD que convierta el salario actual en el primer periodo."
- **S5 (Unit 2, engine).** "El salario del mes se calcula por tramos de fechas, con el ratio /30 que ya existe." "La paga extra se reparte por días naturales del semestre, cada tramo con su salario." "La Seguridad Social del mes usa el salario vigente." "Si un cambio cae a mitad de mes, reparte la base por días entre las dos bases de la tabla de tramos. Documenta esa regla como supuesto pendiente de confirmar con la TGSS." Contract clause: "cada paga se devenga en proporción al salario vigente en cada periodo de su devengo".
- **S6 (Unit 2, receipt).** "Recibo PDF: tiene que leerse bien cuando hay más de un periodo, sin romper el formato oficial ni la regla de que todo esté en español."
- **S7 (Unit 2).** "Las nóminas ya generadas no se recalculan."
- **S8 (vectors, 2026, INDEFINIDO, alta 2026-07-23, cambio 2026-12-01).** December: "salario 661,71; paga extra 869,30 (1.221,00 × 131/184) + 111,48 (661,71 × 31/184) = 980,78; bruto 1.642,49; retribución 661,71 × 14/12 = 772,00 → tramo 4º, base 785,00; trabajadora 50,25; neto 1.592,24; empleadora 174,83; TGSS 225,08". "Un mes completo a media jornada: bruto 661,71, trabajadora 50,25, neto 611,46."

## Tasks

- [x] T1 — S1-S3 — inline — per-component worker rounding in `ssContribution.ts` + receipt rows without residual. Commit `e8a82c0`. RDD: medium, under_budget (pending in slice).
- [x] T2 — S4, S7 — inline — salary periods table, migration 0012 (backfill + triggers), `SalaryPeriodRepository`, wiring. Risk: item 1 (stored data). Commit: see L5.
- [x] T3 — S5, S8 — inline — engine per-period salary, extra pay and SS; run form reads the history. Commit: see L7.
- [ ] T4 — S6 — inline — receipt with more than one period.
- [ ] T5 — S4 — inline — UI to register a salary change.

## Log

- L1 (2026-12-08) User request, verbatim:

  > Quiero dos cambios en el cálculo de nóminas. Sigue CLAUDE.md: ODD, funciones puras, dinero en céntimos y nada de PII real. En engram está el contexto: busca "part-time variation", "per component rounding" y "661,71".
  >
  > CONTEXTO REAL (ya cerrado):
  > - La variación en Import@ss está hecha. Desde el 01/12/2026 la jornada es parcial (20 h/semana, 86 h 40 min/mes) y la retribución declarada es 772,00 €. La TGSS cambió la clave de contrato a 200 (indefinido, tiempo parcial).
  > - Las dos partes firmaron un anexo al contrato que dice: salario 661,71 € brutos mensuales más dos pagas extraordinarias, y "cada paga se devenga en proporción al salario vigente en cada periodo de su devengo". La Unidad 2 debe cumplir esa regla.
  >
  > UNIDAD 1 (arreglo pequeño, hazlo primero): redondear la cuota de la trabajadora componente a componente.
  > La TGSS redondea cada fila de la parte trabajadora por separado y suma las filas ya redondeadas. La app, en cambio, hace un solo redondeo sobre la suma de los tipos (`computeWorkerSsFromBase` en src/features/payroll/domain/ssContribution.ts). Además, el recibo calcula la fila de contingencias comunes como el total menos las otras filas (src/features/payroll/receipt/buildReceiptViewModel.ts), así que puede imprimir una fila que no cuadra con su propio tipo.
  > Evidencia oficial (Import@ss, base 785,00, INDEFINIDO): CC 4,70 % = 36,90; desempleo 1,55 % = 12,17; MEI 0,15 % = 1,18; total trabajadora 50,25 (la app da 50,24). La parte empleadora efectiva es 174,83 y ya cuadra. La TGSS muestra una cuota total de 225,08 (nominal 297,93).
  > - Cada fila es una sola llamada a `multiplyByRatio` (base × tipo × días/30) y el total es la suma exacta de las filas, igual que ya hace la parte empleadora (R-B).
  > - Regresiones que no pueden cambiar: base 1.424,50 con el mes completo da 91,17 y 317,23; base 1.424,50 con 9/30 días da trabajadora 27,35 y total TGSS 122,52.
  > - Comprueba que ninguna nómina ya guardada cambia y que el detector de discrepancias (drift) no salta con esas bases.
  > - Actualiza los comentarios de ADR-3 que justifican el redondeo único.
  >
  > UNIDAD 2: periodos de salario con fecha de efecto.
  > Hoy cada empleada tiene un único `baseGrossCents` (src/services/db/schema.ts). El caso real es: jornada completa (1.221,00 €/mes, 14 pagas) hasta el 2026-11-30 y media jornada (661,71 €/mes, 14 pagas) desde el 2026-12-01. La paga extra de diciembre (INCLUDE_IN_MONTH, `resolveExtraPayCents` en src/features/payroll/domain/engine.ts) prorratea el salario ACTUAL sobre todo el semestre, así que con el salario nuevo paga de menos.
  > Requisitos:
  > 1. Registrar los cambios de salario con su fecha de efecto y conservar el histórico. De forma opcional, registrar también la jornada (completa o parcial, y las horas). Hace falta una migración de BD que convierta el salario actual en el primer periodo. Es de riesgo alto porque toca datos guardados.
  > 2. Motor:
  >    - El salario del mes se calcula por tramos de fechas, con el ratio /30 que ya existe.
  >    - La paga extra se reparte por días naturales del semestre, cada tramo con su salario.
  >    - La Seguridad Social del mes usa el salario vigente.
  >    - Si un cambio cae a mitad de mes, reparte la base por días entre las dos bases de la tabla de tramos. Documenta esa regla como supuesto pendiente de confirmar con la TGSS; no afecta al caso real, que cambia el día 1.
  > 3. Recibo PDF: tiene que leerse bien cuando hay más de un periodo, sin romper el formato oficial ni la regla de que todo esté en español.
  > 4. Las nóminas ya generadas no se recalculan.
  >
  > Vectores de prueba (2026, INDEFINIDO, alta 2026-07-23, cambio 2026-12-01; se aplican junto con la Unidad 1):
  > - Diciembre: salario 661,71; paga extra 869,30 (1.221,00 × 131/184) + 111,48 (661,71 × 31/184) = 980,78; bruto 1.642,49; retribución 661,71 × 14/12 = 772,00 → tramo 4º, base 785,00; trabajadora 50,25; neto 1.592,24; empleadora 174,83; TGSS 225,08
  > - Un mes completo a media jornada: bruto 661,71, trabajadora 50,25, neto 611,46.
  >
  > Necesito la nómina de diciembre antes del 31/12/2026.
- L2 (2026-12-08) Found: synthetic receipt fixtures at base 970,00 persist 62,08 (single rounding); per-row rounding gives 45,59 + 15,04 + 1,46 = 62,09. Those fixtures must move to the new engine output. Any real run saved at a base where the two methods differ would reprint as drifted; the user's saved runs are at 1.424,50 (full month and 9/30), where both agree.
- L3 (2026-12-08) T1 done. RED observed (5 failures in `ssContribution.test.ts`: 50,24 vs 50,25, 225,07 vs 225,08, missing row fields, TEMPORAL 9/30 27,56 vs 27,57). GREEN: `pnpm exec tsc --noEmit` clean (except the pre-existing, git-ignored `seed.local.ts`), `pnpm lint` clean, `pnpm test` 83 suites / 1392 tests pass. Fixtures at base 970,00 moved from 62,08 to 62,09 and at base 1.151,00 from 73,66 to 73,67. New regression test: anchored runs at 1.424,50 full month (91,17 / 317,23) and 9/30 (27,35 / 95,17) still verify with no drift and print rows 66,95 / 22,08 / 2,14 and 20,09 / 6,62 / 0,64. Engine vector added: 661,71 full month -> base 785,00, worker 50,25, net 611,46, employer 174,83. Risk: none for the user's saved runs; any run saved at a base where the two roundings differ would reprint with the worker rows and employer block withheld (documented in the drift detector comment).
- L4 (2026-12-09) User decision, verbatim: "gpgp desbloqueado y si, adelante con ru recomendacion 'Mantenerla como copia del último periodo'." -> `employees.base_gross_cents` stays as a mirror of the latest period.
- L5 (2026-12-09) T2 done. Design: table `salary_periods` (initial period has `effective_from` NULL; optional `jornada` COMPLETA/PARCIAL and `weekly_minutes`). Migration 0012 backfills one initial period per employee from `base_gross_cents`; triggers create the initial period on employee insert, keep the mirror equal to the latest period, refuse a second/deleted/dated initial period and delete periods with the employee. Triggers instead of an app transaction because the expo-sqlite Drizzle driver's transactions are synchronous and the device runs with `PRAGMA foreign_keys` OFF (verified: expo-sqlite build flags have no `SQLITE_DEFAULT_FOREIGN_KEYS`, and no code enables it), so ON DELETE CASCADE never fires. `EmployeeRepository.update({ baseGrossCents })` now corrects the latest period. Tests run the real migration SQL on `node:sqlite` (`src/services/db/testing/migratedSqlite.ts`): backfill leaves `employees` and `payroll_runs` byte-identical (S7), mirror and guards hold. Mutation check: removing the backfill or the mirror ORDER BY makes the suite fail (needs `jest --no-cache`: Jest caches the inlined `.sql` in `migrations.js`). Checks: tsc clean, lint clean, `pnpm test` 85 suites / 1405 tests.
- L6 (2026-12-09) Independent verifier on c53a639 (T2, risk item 1): S4 PASS, S7 PASS, no blockers. Observations taken as follow-ups: (a) `salary_periods_mirror_after_update` does not recompute `OLD.employee_id` when a period moves to another employee (no code does this); (b) a future drizzle-kit rebuild of `employees` (copy, DROP, rename) fails on the triggers and drops the two `employees` triggers, so it must recreate them by hand; (c) "latest" means latest date, so a future-dated period becomes the mirror at once (accepted by L4). Pre-existing, out of scope: pre-anchor runs reprint from `employee.baseGrossCents`; deleting an employee leaves orphan runs.
- L7 (2026-12-09) T3 done. `PayrollInput.salaryPeriods` replaces `baseGrossCents`. The engine splits each interval by salary period (`splitBySalaryPeriods`, the first period also covers earlier days), rounds once per segment and returns `salarySegments`/`extraSegments`. A full month counts commercial days (day 31 counts nothing; the stretch reaching month end runs to day 30), a partial month counts calendar days, as before. INCLUDE_IN_MONTH extra splits the worked semester by calendar days over 181/184. SS: base of the salary in force; with a change inside the month, `sum(base_i x days_i) / sum(days_i)` rounded once, documented as an assumption pending TGSS confirmation. Run form loads the history (`useSalaryPeriodRepository`); an employee without periods is paid its own salary as the initial period; a read failure shows `salary_history_unavailable` and blocks the save (new i18n key es/en). RED observed in `engine.test.ts` (new S8 vectors and existing tests on the new input) before implementing; hook tests were written after the hook change. Differential check: old engine (e8a82c0) vs new with one period, 2592 input combinations (6 salaries x 3 modes x 12 months x 6 date sets x 2 contracts), every field identical. Checks: tsc clean, lint clean, `pnpm test` 1417 tests.
- L8 (2026-12-09) Verifier follow-ups (a) and (b) fixed in migration 0012 (not released yet): the update mirror trigger recomputes both `OLD` and `NEW` employee (moving an employee's only period now aborts on the NOT NULL mirror), and the SQL and schema carry a warning about rebuilding `employees`. Regression test added (moved period). `jest --no-cache src/services/db`: 94 tests pass.
- L9 (2026-12-09) RDD. Slice cb30840..ca5727f with lenses risk+reliability: consent granted, START refused with `lens_context_budget_exceeded` (2276 lines). Reduced to T2 alone (c53a639 over e8a82c0, lens risk): consent granted, approved, acknowledged, authority burned (lineage review-f7f1c1d19f9c407d). Advisory finding R1-001 (non-blocking): `EmployeeRepositoryDrizzle.update` writes the salary in its own statement; with no salary period it updates zero rows and silently drops the salary edit, and a failing employees UPDATE afterwards would leave the salary changed. Unreachable after 0012 (backfill + insert trigger); follow-up: check the affected rows. Pending: e802723 and ca5727f stay under budget in the open slice (base c53a639).
