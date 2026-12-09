/** Container screen for an employee's salary history (S4): owns `useSalaryHistory`. */

import { useSalaryHistory } from '../domain';
import { SalaryHistoryView } from './components/SalaryHistoryView';

export interface SalaryHistoryScreenProps {
  readonly employeeId: string;
}

export function SalaryHistoryScreen({ employeeId }: SalaryHistoryScreenProps) {
  const { periods, loading, loadError, values, errors, setField, saving, saveError, submit, remove } = useSalaryHistory(employeeId);

  return (
    <SalaryHistoryView
      periods={periods}
      loading={loading}
      loadError={loadError}
      values={values}
      errors={errors}
      onChangeField={setField}
      saving={saving}
      saveError={saveError}
      onSubmit={() => void submit()}
      onRemove={(periodId) => void remove(periodId)}
    />
  );
}
