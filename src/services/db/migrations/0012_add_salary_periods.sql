CREATE TABLE `salary_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`employee_id` text NOT NULL,
	`effective_from` text,
	`base_gross_cents` integer NOT NULL,
	`jornada` text,
	`weekly_minutes` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `salary_periods_employee_effective_unique` ON `salary_periods` (`employee_id`,`effective_from`);--> statement-breakpoint
-- Hand-written below this line (drizzle-kit does not model data moves or triggers).
-- WARNING for later migrations: a drizzle-kit rebuild of `employees` (copy to
-- __new_employees, DROP, rename) fails on the triggers below and drops the two
-- triggers ON `employees`. Such a migration must drop these triggers first and
-- recreate all of them afterwards, by hand.
-- Backfill: every existing employee's current salary becomes its initial period
-- (effective_from NULL = in force since the start of the employment).
INSERT INTO `salary_periods` (`id`, `employee_id`, `effective_from`, `base_gross_cents`, `jornada`, `weekly_minutes`, `created_at`)
SELECT lower(hex(randomblob(16))), `id`, NULL, `base_gross_cents`, NULL, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM `employees`;
--> statement-breakpoint
-- A new employee gets its initial period from the salary it is created with.
CREATE TRIGGER `employees_create_initial_salary_period` AFTER INSERT ON `employees`
BEGIN
  INSERT INTO `salary_periods` (`id`, `employee_id`, `effective_from`, `base_gross_cents`, `jornada`, `weekly_minutes`, `created_at`)
  VALUES (lower(hex(randomblob(16))), NEW.`id`, NULL, NEW.`base_gross_cents`, NULL, NULL, CAST(strftime('%s', 'now') AS INTEGER) * 1000);
END;
--> statement-breakpoint
-- The app does not enable PRAGMA foreign_keys, so ON DELETE CASCADE alone would
-- leave orphan periods behind.
CREATE TRIGGER `employees_delete_salary_periods` AFTER DELETE ON `employees`
BEGIN
  DELETE FROM `salary_periods` WHERE `employee_id` = OLD.`id`;
END;
--> statement-breakpoint
-- Exactly one initial period per employee: no second one, none removed while the employee exists.
CREATE TRIGGER `salary_periods_single_initial` BEFORE INSERT ON `salary_periods`
WHEN NEW.`effective_from` IS NULL
  AND EXISTS (SELECT 1 FROM `salary_periods` WHERE `employee_id` = NEW.`employee_id` AND `effective_from` IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'salary_periods: an employee has exactly one initial period');
END;
--> statement-breakpoint
CREATE TRIGGER `salary_periods_keep_initial` BEFORE DELETE ON `salary_periods`
WHEN OLD.`effective_from` IS NULL
  AND EXISTS (SELECT 1 FROM `employees` WHERE `id` = OLD.`employee_id`)
BEGIN
  SELECT RAISE(ABORT, 'salary_periods: the initial period cannot be deleted');
END;
--> statement-breakpoint
CREATE TRIGGER `salary_periods_initial_stays_initial` BEFORE UPDATE OF `effective_from` ON `salary_periods`
WHEN (OLD.`effective_from` IS NULL) <> (NEW.`effective_from` IS NULL)
BEGIN
  SELECT RAISE(ABORT, 'salary_periods: the initial period cannot be dated, nor a dated one made initial');
END;
--> statement-breakpoint
-- Mirror: employees.base_gross_cents always equals the latest period's salary.
CREATE TRIGGER `salary_periods_mirror_after_insert` AFTER INSERT ON `salary_periods`
BEGIN
  UPDATE `employees` SET `base_gross_cents` = (
    SELECT `base_gross_cents` FROM `salary_periods` WHERE `employee_id` = NEW.`employee_id`
    ORDER BY COALESCE(`effective_from`, '') DESC LIMIT 1
  ) WHERE `id` = NEW.`employee_id`;
END;
--> statement-breakpoint
-- Both the old and the new employee: a period moved to another employee
-- changes the latest period of each. Moving an employee's only period leaves
-- it with none, and the NOT NULL mirror then aborts the statement.
CREATE TRIGGER `salary_periods_mirror_after_update` AFTER UPDATE ON `salary_periods`
BEGIN
  UPDATE `employees` SET `base_gross_cents` = (
    SELECT `sp`.`base_gross_cents` FROM `salary_periods` AS `sp` WHERE `sp`.`employee_id` = `employees`.`id`
    ORDER BY COALESCE(`sp`.`effective_from`, '') DESC LIMIT 1
  ) WHERE `id` IN (OLD.`employee_id`, NEW.`employee_id`);
END;
--> statement-breakpoint
CREATE TRIGGER `salary_periods_mirror_after_delete` AFTER DELETE ON `salary_periods`
BEGIN
  UPDATE `employees` SET `base_gross_cents` = (
    SELECT `base_gross_cents` FROM `salary_periods` WHERE `employee_id` = OLD.`employee_id`
    ORDER BY COALESCE(`effective_from`, '') DESC LIMIT 1
  ) WHERE `id` = OLD.`employee_id`;
END;
