import { Text } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { FormScrollView } from '@/core';
import { i18n } from '@/core/i18n';
import type { SalaryPeriod } from '@/types';
import { cents } from '@/types/money';

import { SalaryHistoryView, type SalaryHistoryViewProps } from './SalaryHistoryView';

// Placeholders only; the amounts are the feature's own (CLAUDE.md §6).

const initial: SalaryPeriod = { id: 'p0', employeeId: 'e1', effectiveFrom: null, baseGrossCents: cents(122100), jornada: null, weeklyMinutes: null, createdAt: 0 };
const december: SalaryPeriod = { id: 'p1', employeeId: 'e1', effectiveFrom: '2026-12-01', baseGrossCents: cents(66171), jornada: 'PARCIAL', weeklyMinutes: 1350, createdAt: 0 };

const baseProps: SalaryHistoryViewProps = {
  periods: [initial, december],
  loading: false,
  loadError: null,
  values: { effectiveFrom: '', baseGross: '', jornada: '', weeklyHours: '' },
  errors: {},
  onChangeField: () => {},
  saving: false,
  saveError: null,
  onSubmit: () => {},
  onRemove: () => {},
};

async function render(props: SalaryHistoryViewProps): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(<SalaryHistoryView {...props} />);
  });
  return renderer;
}

function textOf(renderer: ReactTestRenderer, testID: string): string {
  const flatten = (node: unknown): string =>
    typeof node === 'string' ? node : Array.isArray(node) ? node.map(flatten).join('') : '';
  return renderer.root
    .findByProps({ testID })
    .findAllByType(Text)
    .map((node) => flatten(node.props.children))
    .join(' | ');
}

describe('SalaryHistoryView (S4)', () => {
  it('scrolls through FormScrollView, as every screen with inputs must', async () => {
    const renderer = await render(baseProps);
    expect(renderer.root.findAllByType(FormScrollView)).toHaveLength(1);
  });

  it('lists each period with its start, salary, jornada and hours', async () => {
    const renderer = await render(baseProps);

    expect(textOf(renderer, 'salary-history-period-p0')).toContain('Desde el inicio');
    expect(textOf(renderer, 'salary-history-period-p1')).toContain('Desde el 2026-12-01');
    expect(textOf(renderer, 'salary-history-period-p1')).toContain('661,71 €/mes · Jornada parcial · 22,5 h/semana');
  });

  it('offers removal for a dated period only, never for the initial one', async () => {
    const onRemove = jest.fn();
    const renderer = await render({ ...baseProps, onRemove });

    expect(renderer.root.findAllByProps({ testID: 'salary-history-remove-p0' })).toHaveLength(0);
    await act(async () => {
      renderer.root.findByProps({ testID: 'salary-history-remove-p1' }).props.onPress();
    });
    expect(onRemove).toHaveBeenCalledWith('p1');
  });

  it('maps the form error codes to Spanish messages', async () => {
    const renderer = await render({ ...baseProps, errors: { effectiveFrom: 'duplicate', baseGross: 'not_positive', weeklyHours: 'invalid' } });

    const texts = renderer.root.findAllByType(Text).map((node) => node.props.children);
    expect(texts).toEqual(
      expect.arrayContaining([
        'Ya hay un cambio de salario con esa fecha.',
        'El salario bruto debe ser mayor que cero.',
        'Introduce las horas semanales (ej. 20 o 22,5).',
      ]),
    );
  });

  it('is localized in English too', async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
    const renderer = await render(baseProps);

    expect(textOf(renderer, 'salary-history-period-p0')).toContain('From the start');
    expect(textOf(renderer, 'salary-history-period-p1')).toContain('Part time');
  });
});
