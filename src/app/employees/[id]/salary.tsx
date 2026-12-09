import { useLocalSearchParams } from 'expo-router';

import { SalaryHistoryScreen } from '@/features/employees/screens';

// Thin expo-router wrapper (CLAUDE.md §3: no logic in route files).
export default function SalaryHistoryRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <SalaryHistoryScreen employeeId={id} />;
}
