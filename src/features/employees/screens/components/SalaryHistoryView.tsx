/**
 * Presentational (props-only) salary history (S4): the periods in force, oldest
 * first, and a form to record a change with its effective date. Maps the
 * domain's error codes to localized copy here.
 */

import { Pressable, Text, TextInput, View } from 'react-native';

import { FormScrollView } from '@/core';
import { useTranslation } from '@/core/i18n';
import type { Jornada, SalaryPeriod } from '@/types';
import { toEuros } from '@/types/money';

import type { SalaryChangeErrors, SalaryChangeInput, SalaryHistoryLoadError, SalaryHistorySaveError } from '../../domain';

const EUR_FORMATTER = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const HOURS_FORMATTER = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 });
const JORNADA_OPTIONS: readonly (Jornada | '')[] = ['', 'COMPLETA', 'PARCIAL'];

export interface SalaryHistoryViewProps {
  readonly periods: readonly SalaryPeriod[];
  readonly loading: boolean;
  readonly loadError: SalaryHistoryLoadError | null;
  readonly values: SalaryChangeInput;
  readonly errors: SalaryChangeErrors;
  readonly onChangeField: <K extends keyof SalaryChangeInput>(field: K, value: SalaryChangeInput[K]) => void;
  readonly saving: boolean;
  readonly saveError: SalaryHistorySaveError | null;
  readonly onSubmit: () => void;
  readonly onRemove: (periodId: string) => void;
}

export function SalaryHistoryView({
  periods,
  loading,
  loadError,
  values,
  errors,
  onChangeField,
  saving,
  saveError,
  onSubmit,
  onRemove,
}: SalaryHistoryViewProps) {
  const { t } = useTranslation();
  const dateHint = t(($) => $.common.dateHint);
  // Narrowed copies: TS drops `errors.x` narrowing inside the selector callbacks.
  const effectiveFromError = errors.effectiveFrom;
  const baseGrossError = errors.baseGross;
  const weeklyHoursError = errors.weeklyHours;

  const jornadaLabel = (option: Jornada | ''): string =>
    option === '' ? t(($) => $.employees.salaryHistory.jornadaNone) : t(($) => $.employees.salaryHistory.jornada[option]);

  return (
    <FormScrollView contentContainerClassName="gap-4 p-4">
      <Text className="text-sm text-slate-400">{t(($) => $.employees.salaryHistory.intro)}</Text>

      {loading ? (
        <Text className="text-slate-400">{t(($) => $.employees.salaryHistory.loading)}</Text>
      ) : loadError !== null ? (
        <View>
          <Text testID="salary-history-load-error" className="text-red-400">
            {t(($) => $.employees.salaryHistory.errors[loadError.code])}
          </Text>
          <Text className="text-sm text-slate-400">{loadError.detail}</Text>
        </View>
      ) : (
        <View className="gap-2">
          {periods.map((period) => (
            <View key={period.id} testID={`salary-history-period-${period.id}`} className="flex-row items-center justify-between rounded-md bg-slate-800 px-3 py-2">
              <View className="flex-1">
                <Text className="text-white">
                  {period.effectiveFrom === null
                    ? t(($) => $.employees.salaryHistory.initial)
                    : t(($) => $.employees.salaryHistory.from, { date: period.effectiveFrom })}
                </Text>
                <Text className="text-slate-300">
                  {t(($) => $.employees.salaryHistory.perMonth, { amount: EUR_FORMATTER.format(toEuros(period.baseGrossCents)) })}
                  {period.jornada !== null ? ` · ${t(($) => $.employees.salaryHistory.jornada[period.jornada ?? 'COMPLETA'])}` : ''}
                  {period.weeklyMinutes !== null
                    ? ` · ${t(($) => $.employees.salaryHistory.weeklyHours, { hours: HOURS_FORMATTER.format(period.weeklyMinutes / 60) })}`
                    : ''}
                </Text>
                {period.effectiveFrom === null ? (
                  <Text className="text-xs text-slate-400">{t(($) => $.employees.salaryHistory.initialHint)}</Text>
                ) : null}
              </View>
              {period.effectiveFrom !== null ? (
                <Pressable testID={`salary-history-remove-${period.id}`} accessibilityRole="button" onPress={() => onRemove(period.id)}>
                  <Text className="text-red-400">{t(($) => $.employees.salaryHistory.remove)}</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
        </View>
      )}

      <Text className="mt-2 text-lg font-semibold text-white">{t(($) => $.employees.salaryHistory.newChange)}</Text>

      <View>
        <Text className="mb-1 text-slate-300">{t(($) => $.employees.salaryHistory.labels.effectiveFrom)}</Text>
        <TextInput
          testID="salary-history-effective-from"
          className="rounded-md bg-slate-800 px-3 py-2 text-white"
          value={values.effectiveFrom}
          onChangeText={(text) => onChangeField('effectiveFrom', text)}
          placeholder={dateHint}
          placeholderTextColor="#94a3b8"
        />
        {effectiveFromError !== undefined ? (
          <Text className="mt-1 text-sm text-red-400">
            {t(($) => $.employees.salaryHistory.formErrors.effectiveFrom[effectiveFromError], { hint: dateHint })}
          </Text>
        ) : null}
      </View>

      <View>
        <Text className="mb-1 text-slate-300">{t(($) => $.employees.salaryHistory.labels.baseGross)}</Text>
        <TextInput
          testID="salary-history-base-gross"
          className="rounded-md bg-slate-800 px-3 py-2 text-white"
          value={values.baseGross}
          onChangeText={(text) => onChangeField('baseGross', text)}
          placeholder={t(($) => $.employees.salaryHistory.placeholders.baseGross)}
          placeholderTextColor="#94a3b8"
          keyboardType="decimal-pad"
        />
        {baseGrossError !== undefined ? (
          <Text className="mt-1 text-sm text-red-400">{t(($) => $.employees.salaryHistory.formErrors.baseGross[baseGrossError])}</Text>
        ) : null}
      </View>

      <View>
        <Text className="mb-1 text-slate-300">{t(($) => $.employees.salaryHistory.labels.jornada)}</Text>
        <View className="flex-row gap-2">
          {JORNADA_OPTIONS.map((option) => {
            const selected = values.jornada === option;
            return (
              <Pressable
                key={option === '' ? 'none' : option}
                testID={`salary-history-jornada-${option === '' ? 'none' : option}`}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                onPress={() => onChangeField('jornada', option)}
                className={`rounded-md px-3 py-2 ${selected ? 'bg-emerald-800' : 'bg-slate-800'}`}
              >
                <Text className={selected ? 'font-semibold text-emerald-300' : 'text-white'}>{jornadaLabel(option)}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <View>
        <Text className="mb-1 text-slate-300">{t(($) => $.employees.salaryHistory.labels.weeklyHours)}</Text>
        <TextInput
          testID="salary-history-weekly-hours"
          className="rounded-md bg-slate-800 px-3 py-2 text-white"
          value={values.weeklyHours}
          onChangeText={(text) => onChangeField('weeklyHours', text)}
          placeholder={t(($) => $.employees.salaryHistory.placeholders.weeklyHours)}
          placeholderTextColor="#94a3b8"
          keyboardType="decimal-pad"
        />
        {weeklyHoursError !== undefined ? (
          <Text className="mt-1 text-sm text-red-400">{t(($) => $.employees.salaryHistory.formErrors.weeklyHours[weeklyHoursError])}</Text>
        ) : null}
      </View>

      {saveError !== null ? (
        <Text testID="salary-history-save-error" className="text-red-400">
          {t(($) => $.employees.salaryHistory.errors[saveError.code], { detail: saveError.detail })}
        </Text>
      ) : null}

      <Pressable
        testID="salary-history-submit"
        accessibilityRole="button"
        disabled={saving}
        onPress={onSubmit}
        className={`items-center rounded-md px-4 py-3 ${saving ? 'bg-slate-700' : 'bg-emerald-600'}`}
      >
        <Text className="font-semibold text-white">
          {saving ? t(($) => $.employees.salaryHistory.saving) : t(($) => $.employees.salaryHistory.submit)}
        </Text>
      </Pressable>
    </FormScrollView>
  );
}
