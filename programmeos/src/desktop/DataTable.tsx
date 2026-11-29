import { useMemo, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { Checkbox, Icon, Text } from '@/components';
import { useTheme } from '@/theme';

import { DButton, Hoverable } from './ui';

export type Column<T> = {
  key: string;
  header: string;
  /** Fixed width in px; otherwise flex */
  width?: number;
  flex?: number;
  align?: 'left' | 'right' | 'center';
  render: (row: T) => ReactNode;
  /** Value used for sorting; omit to make the column unsortable */
  sort?: (row: T) => string | number;
  minWidth?: number;
};

export type BulkAction<T> = { label: string; icon?: Parameters<typeof DButton>[0]['icon']; onPress: (rows: T[]) => void; variant?: 'primary' | 'secondary' | 'danger' | 'tinted' };

type Props<T> = {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  onRowPress?: (row: T) => void;
  selectable?: boolean;
  bulkActions?: BulkAction<T>[];
  initialSort?: { key: string; dir: 'asc' | 'desc' };
  empty?: ReactNode;
  dense?: boolean;
  selectedKey?: string;
  rowTone?: (row: T) => 'danger' | 'warning' | undefined;
  /** Render at least this wide and scroll horizontally on narrow windows */
  minTableWidth?: number;
};

/**
 * Sortable data table with row hover, keyboard-focusable rows, optional multi-select and a
 * bulk-action bar. Designed for dense but readable operational lists on desktop.
 */
export function DataTable<T>({ rows, columns, rowKey, onRowPress, selectable, bulkActions = [], initialSort, empty, dense, selectedKey, rowTone, minTableWidth = 720 }: Props<T>) {
  const { colors } = useTheme();
  const [sort, setSort] = useState(initialSort);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // Horizontal scrollers size to their content's max-content width; pin the table to the
  // measured container width instead so flexible columns wrap and truncate as intended.
  const [boxWidth, setBoxWidth] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    if (!col?.sort) return rows;
    const get = col.sort;
    return [...rows].sort((a, b) => {
      const x = get(a);
      const y = get(b);
      const r = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sort.dir === 'asc' ? r : -r;
    });
  }, [rows, columns, sort]);
  const keys = sorted.map(rowKey);
  const allSelected = selectable && keys.length > 0 && keys.every((k) => selected.has(k));
  const selRows = sorted.filter((r) => selected.has(rowKey(r)));
  const toggle = (k: string) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    return n;
  });
  const cellStyle = (c: Column<T>) => ({ width: c.width, flex: c.width ? undefined : (c.flex ?? 1), minWidth: c.minWidth, overflow: 'hidden' as const, alignItems: c.align === 'right' ? ('flex-end' as const) : c.align === 'center' ? ('center' as const) : ('flex-start' as const), paddingHorizontal: 10 });
  const pad = dense ? 7 : 10;

  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden' }} onLayout={(e) => setBoxWidth(Math.floor(e.nativeEvent.layout.width) - 2)}>
      {selectable && selRows.length ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: colors.accentSoft, borderBottomWidth: 1, borderBottomColor: colors.border }} accessibilityRole="toolbar">
          <Text variant="label" tone="accent" style={{ flex: 1 }}>
            {selRows.length} selected
          </Text>
          {bulkActions.map((a) => (
            <DButton
              key={a.label}
              label={a.label}
              icon={a.icon}
              size="sm"
              variant={a.variant ?? 'secondary'}
              onPress={() => {
                a.onPress(selRows);
                setSelected(new Set());
              }}
            />
          ))}
          <DButton label="Clear" size="sm" variant="ghost" onPress={() => setSelected(new Set())} />
        </View>
      ) : null}
      <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }} showsHorizontalScrollIndicator>
        <View style={{ width: Math.max(boxWidth, minTableWidth) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surfaceAlt }} accessibilityRole="header">
            {selectable ? (
              <View style={{ width: 40, alignItems: 'center' }}>
                <Checkbox checked={!!allSelected} onChange={() => setSelected(allSelected ? new Set() : new Set(keys))} tone="accent" size={18} accessibilityLabel="Select all" />
              </View>
            ) : null}
            {columns.map((c) => {
              const active = sort?.key === c.key;
              return (
                <Hoverable
                  key={c.key}
                  disabled={!c.sort}
                  onPress={c.sort ? () => setSort(active ? { key: c.key, dir: sort!.dir === 'asc' ? 'desc' : 'asc' } : { key: c.key, dir: 'asc' }) : undefined}
                  accessibilityLabel={c.sort ? `Sort by ${c.header}` : c.header}
                  style={[cellStyle(c), { flexDirection: 'row', alignItems: 'center', gap: 4, justifyContent: c.align === 'right' ? 'flex-end' : c.align === 'center' ? 'center' : 'flex-start' }]}
                  hoverStyle={{ backgroundColor: 'transparent' }}>
                  <Text variant="caption" tone={active ? 'primary' : 'tertiary'} style={{ textTransform: 'uppercase', letterSpacing: 0.5 }} numberOfLines={1}>
                    {c.header}
                  </Text>
                  {c.sort ? <Icon name={active ? (sort!.dir === 'asc' ? 'chevron-up' : 'chevron-down') : 'chevrons-up-down'} size={12} tone={active ? 'primary' : 'tertiary'} /> : null}
                </Hoverable>
              );
            })}
          </View>
          {sorted.length ? (
            sorted.map((r, i) => {
              const k = rowKey(r);
              const tone = rowTone?.(r);
              const isSel = selected.has(k) || selectedKey === k;
              return (
                <Hoverable
                  key={k}
                  onPress={onRowPress ? () => onRowPress(r) : undefined}
                  accessibilityRole={onRowPress ? 'button' : 'none'}
                  style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: pad, borderTopWidth: i ? 1 : 0, borderTopColor: colors.separator, backgroundColor: isSel ? colors.accentSoft : undefined, borderLeftWidth: tone ? 3 : 0, borderLeftColor: tone === 'danger' ? colors.danger : colors.warning }}
                  hoverStyle={{ backgroundColor: isSel ? colors.accentSoftStrong : colors.surfacePressed }}>
                  {selectable ? (
                    <View style={{ width: 40, alignItems: 'center' }}>
                      <Checkbox checked={selected.has(k)} onChange={() => toggle(k)} tone="accent" size={18} accessibilityLabel="Select row" />
                    </View>
                  ) : null}
                  {columns.map((c) => (
                    <View key={c.key} style={cellStyle(c)}>
                      {c.render(r)}
                    </View>
                  ))}
                </Hoverable>
              );
            })
          ) : (
            <View style={{ padding: 32, alignItems: 'center' }}>{empty ?? <Text tone="secondary">Nothing to show</Text>}</View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

/** Two-line cell: primary + secondary text. */
export function Cell({ title, subtitle, strong = true }: { title: string; subtitle?: string; strong?: boolean }) {
  return (
    <View style={{ minWidth: 0, alignSelf: 'stretch' }}>
      <Text variant={strong ? 'label' : 'footnote'} weight={strong ? 'semibold' : 'regular'} numberOfLines={1}>
        {title}
      </Text>
      {subtitle ? (
        <Text variant="caption" tone="tertiary" numberOfLines={1} style={{ marginTop: 1 }}>
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
}

export function NumCell({ value, tone }: { value: string; tone?: 'danger' | 'success' | 'warning' | 'accent' }) {
  return (
    <Text variant="footnote" weight="medium" tabular tone={tone ?? 'primary'}>
      {value}
    </Text>
  );
}
