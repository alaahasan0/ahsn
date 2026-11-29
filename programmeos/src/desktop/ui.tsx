import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, type StyleProp, type ViewInstance, type ViewStyle } from 'react-native';

import { Icon, Text, type IconName } from '@/components';
import { toneColors, type Tone } from '@/components/ui/StatusPill';
import { useTheme } from '@/theme';

/**
 * Desktop interaction primitives: hover states, menus, dialogs, side panels, page chrome.
 * Built on React Native primitives so they render through react-native-web with the same
 * design tokens as the mobile app (light and dark themes included).
 */

// ─── Hover ────────────────────────────────────────────────────────────────────

export function Hoverable({ onPress, children, style, hoverStyle, pressedStyle, disabled, accessibilityLabel, accessibilityRole = 'button', selected, onLongPress }: { onPress?: () => void; onLongPress?: () => void; children: ReactNode | ((s: { hovered: boolean; pressed: boolean }) => ReactNode); style?: StyleProp<ViewStyle>; hoverStyle?: StyleProp<ViewStyle>; pressedStyle?: StyleProp<ViewStyle>; disabled?: boolean; accessibilityLabel?: string; accessibilityRole?: 'button' | 'link' | 'tab' | 'menuitem' | 'checkbox' | 'row' | 'none'; selected?: boolean }) {
  const [hovered, setHovered] = useState(false);
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      accessibilityRole={accessibilityRole === 'row' || accessibilityRole === 'none' ? undefined : accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityState={selected !== undefined ? { selected } : undefined}
      style={({ pressed }) => [style, hovered && !disabled && (hoverStyle ?? { backgroundColor: colors.surfacePressed }), pressed && !disabled && pressedStyle, Platform.OS === 'web' ? ({ cursor: onPress && !disabled ? 'pointer' : 'default' } as ViewStyle) : null]}>
      {({ pressed }) => (typeof children === 'function' ? children({ hovered, pressed }) : children)}
    </Pressable>
  );
}

// ─── Buttons (dense desktop sizing) ───────────────────────────────────────────

export function DButton({ label, icon, onPress, variant = 'secondary', disabled, iconRight, size = 'md', accessibilityLabel }: { label?: string; icon?: IconName; iconRight?: IconName; onPress?: () => void; variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success' | 'tinted'; disabled?: boolean; size?: 'sm' | 'md'; accessibilityLabel?: string }) {
  const { colors } = useTheme();
  const v = {
    primary: { bg: colors.primary, fg: colors.textOnAccent, border: colors.primary, hover: colors.primaryPressed },
    secondary: { bg: colors.surface, fg: colors.text, border: colors.borderStrong, hover: colors.surfacePressed },
    ghost: { bg: 'transparent', fg: colors.textSecondary, border: 'transparent', hover: colors.surfacePressed },
    danger: { bg: colors.dangerSoft, fg: colors.dangerText, border: 'transparent', hover: colors.dangerSoft },
    success: { bg: colors.success, fg: '#FFFFFF', border: colors.success, hover: colors.success },
    tinted: { bg: colors.accentSoft, fg: colors.accentText, border: 'transparent', hover: colors.accentSoftStrong },
  }[variant];
  const h = size === 'sm' ? 28 : 34;
  return (
    <Hoverable onPress={onPress} disabled={disabled} accessibilityLabel={accessibilityLabel ?? label} style={{ height: h, paddingHorizontal: label ? (size === 'sm' ? 10 : 12) : 0, width: label ? undefined : h, borderRadius: 8, backgroundColor: v.bg, borderWidth: 1, borderColor: v.border, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, opacity: disabled ? 0.45 : 1 }} hoverStyle={{ backgroundColor: v.hover }}>
      {icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} color={v.fg} strokeWidth={2} /> : null}
      {label ? (
        <Text variant={size === 'sm' ? 'footnote' : 'label'} weight="semibold" color={v.fg} numberOfLines={1}>
          {label}
        </Text>
      ) : null}
      {iconRight ? <Icon name={iconRight} size={14} color={v.fg} strokeWidth={2} /> : null}
    </Hoverable>
  );
}

// ─── Menus & dropdowns (anchored popovers) ────────────────────────────────────

export type MenuItem = { label: string; icon?: IconName; onPress?: () => void; detail?: string; destructive?: boolean; disabled?: boolean; selected?: boolean; divider?: boolean; header?: boolean };

type Anchor = { x: number; y: number; w: number; h: number };

/**
 * Trigger + anchored popover. The trigger receives `open`; the content receives `close`.
 * Measuring happens in the press handler, never during render.
 */
export function Dropdown({ trigger, children, width = 260, align = 'left', maxHeight }: { trigger: (open: () => void) => ReactNode; children: (close: () => void) => ReactNode; width?: number; align?: 'left' | 'right'; maxHeight?: number }) {
  const ref = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const open = () => ref.current?.measureInWindow((x: number, y: number, w: number, h: number) => setAnchor({ x, y, w, h }));
  const close = () => setAnchor(null);
  // `open` only reads the ref inside the trigger's press handler; the compiler cannot see
  // through the render-prop, so the call is exempted here.
  // eslint-disable-next-line react-hooks/refs
  const triggerNode = trigger(open);
  return (
    <>
      <View ref={ref} collapsable={false}>
        {triggerNode}
      </View>
      <Popover anchor={anchor} onClose={close} width={width} align={align} maxHeight={maxHeight}>
        {children(close)}
      </Popover>
    </>
  );
}

/** Floating surface positioned under (or above) an anchor rectangle. */
export function Popover({ anchor, onClose, children, width = 260, align = 'left', maxHeight = 420 }: { anchor: Anchor | null; onClose: () => void; children: ReactNode; width?: number; align?: 'left' | 'right'; maxHeight?: number }) {
  const { colors } = useTheme();
  useEscape(!!anchor, onClose);
  if (!anchor) return null;
  const winW = Platform.OS === 'web' && typeof window !== 'undefined' ? window.innerWidth : 1200;
  const winH = Platform.OS === 'web' && typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(8, Math.min(winW - width - 8, align === 'right' ? anchor.x + anchor.w - width : anchor.x));
  const below = anchor.y + anchor.h + 6;
  const top = below + maxHeight > winH && anchor.y > winH / 2 ? Math.max(8, anchor.y - Math.min(maxHeight, anchor.y - 16) - 6) : below;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
      <View style={[styles.popover, { left, top, width, maxHeight: Math.min(maxHeight, winH - top - 12), backgroundColor: colors.surfaceRaised, borderColor: colors.border, shadowColor: colors.shadow }]}>
        <ScrollView>{children}</ScrollView>
      </View>
    </Modal>
  );
}

export function MenuList({ items, onDone }: { items: MenuItem[]; onDone: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ paddingVertical: 4 }} accessibilityRole="menu">
      {items.map((i, idx) =>
        i.divider ? (
          <View key={`d${idx}`} style={{ height: 1, backgroundColor: colors.separator, marginVertical: 4 }} />
        ) : i.header ? (
          <Text key={`h${idx}`} variant="overline" tone="tertiary" style={{ paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 }}>
            {i.label}
          </Text>
        ) : (
          <Hoverable
            key={i.label + idx}
            accessibilityRole="menuitem"
            disabled={i.disabled}
            onPress={() => {
              onDone();
              i.onPress?.();
            }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, marginHorizontal: 4, borderRadius: 6, opacity: i.disabled ? 0.45 : 1 }}>
            {i.icon ? <Icon name={i.icon} size={16} tone={i.destructive ? 'danger' : 'secondary'} /> : null}
            <View style={{ flex: 1 }}>
              <Text variant="callout" tone={i.destructive ? 'danger' : 'primary'} numberOfLines={1}>
                {i.label}
              </Text>
              {i.detail ? (
                <Text variant="caption" tone="tertiary" numberOfLines={1}>
                  {i.detail}
                </Text>
              ) : null}
            </View>
            {i.selected ? <Icon name="check" size={15} tone="accent" /> : null}
          </Hoverable>
        ),
      )}
    </View>
  );
}

/** Button that opens a menu. */
export function MenuButton({ items, label, icon = 'ellipsis', variant = 'ghost', width = 240, align = 'right', accessibilityLabel }: { items: MenuItem[]; label?: string; icon?: IconName; variant?: 'primary' | 'secondary' | 'ghost' | 'tinted'; width?: number; align?: 'left' | 'right'; accessibilityLabel?: string }) {
  return (
    <Dropdown width={width} align={align} trigger={(open) => <DButton label={label} icon={icon} iconRight={label ? 'chevron-down' : undefined} variant={variant} onPress={open} accessibilityLabel={accessibilityLabel ?? label ?? 'More actions'} />}>
      {(close) => <MenuList items={items} onDone={close} />}
    </Dropdown>
  );
}

/** Compact select (filter dropdown). */
export function SelectMenu<T extends string>({ value, options, onChange, label, icon, width = 220, minWidth }: { value: T; options: { value: T; label: string; detail?: string }[]; onChange: (v: T) => void; label?: string; icon?: IconName; width?: number; minWidth?: number }) {
  const { colors } = useTheme();
  const current = options.find((o) => o.value === value);
  return (
    <Dropdown
      width={width}
      trigger={(open) => (
        <Hoverable onPress={open} accessibilityLabel={`${label ?? 'Filter'}: ${current?.label}`} style={{ height: 34, minWidth, paddingHorizontal: 10, borderRadius: 8, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {icon ? <Icon name={icon} size={15} tone="tertiary" /> : null}
          {label ? (
            <Text variant="footnote" tone="tertiary">
              {label}
            </Text>
          ) : null}
          <Text variant="footnote" weight="semibold" numberOfLines={1} style={{ flexShrink: 1 }}>
            {current?.label}
          </Text>
          <Icon name="chevron-down" size={14} tone="tertiary" />
        </Hoverable>
      )}>
      {(close) => <MenuList items={options.map((o) => ({ label: o.label, detail: o.detail, selected: o.value === value, onPress: () => onChange(o.value) }))} onDone={close} />}
    </Dropdown>
  );
}

// ─── Dialog & side panel ──────────────────────────────────────────────────────

export function useEscape(active: boolean, onEscape: () => void) {
  const cb = useRef(onEscape);
  useEffect(() => {
    cb.current = onEscape;
  }, [onEscape]);
  useEffect(() => {
    if (!active || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [active]);
}

export function DesktopDialog({ visible, onClose, title, subtitle, children, footer, width = 560 }: { visible: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; width?: number }) {
  const { colors } = useTheme();
  useEscape(visible, onClose);
  if (!visible) return null;
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay, alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close dialog" />
        <View accessibilityViewIsModal style={[styles.dialog, { width, maxWidth: '100%', backgroundColor: colors.surfaceRaised, borderColor: colors.border, shadowColor: colors.shadow }]}>
          <View style={[styles.dialogHeader, { borderBottomColor: colors.separator }]}>
            <View style={{ flex: 1 }}>
              <Text variant="title3" accessibilityRole="header">
                {title}
              </Text>
              {subtitle ? (
                <Text variant="footnote" tone="secondary" style={{ marginTop: 2 }}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <DButton icon="x" variant="ghost" onPress={onClose} accessibilityLabel="Close" />
          </View>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 20, gap: 14 }}>
            {children}
          </ScrollView>
          {footer ? <View style={[styles.dialogFooter, { borderTopColor: colors.separator }]}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

/** Slide-over panel from the right for record details. */
export function SidePanel({ visible, onClose, title, subtitle, children, footer, width = 460, headerRight }: { visible: boolean; onClose: () => void; title: string; subtitle?: string; children: ReactNode; footer?: ReactNode; width?: number; headerRight?: ReactNode }) {
  const { colors } = useTheme();
  useEscape(visible, onClose);
  if (!visible) return null;
  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose}>
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row' }]}>
        <Pressable style={{ flex: 1, backgroundColor: colors.overlay }} onPress={onClose} accessibilityLabel="Close panel" />
        <View accessibilityViewIsModal style={{ width, maxWidth: '92%', backgroundColor: colors.surfaceRaised, borderLeftWidth: 1, borderLeftColor: colors.border }}>
          <View style={[styles.dialogHeader, { borderBottomColor: colors.separator }]}>
            <View style={{ flex: 1 }}>
              <Text variant="title3" numberOfLines={2} accessibilityRole="header">
                {title}
              </Text>
              {subtitle ? (
                <Text variant="footnote" tone="secondary" style={{ marginTop: 2 }}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {headerRight}
            <DButton icon="x" variant="ghost" onPress={onClose} accessibilityLabel="Close panel" />
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20, gap: 16 }}>
            {children}
          </ScrollView>
          {footer ? <View style={[styles.dialogFooter, { borderTopColor: colors.separator }]}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

// ─── Page chrome ──────────────────────────────────────────────────────────────

/** Desktop page: header (title, actions), optional tabs/toolbar, scrolling body. */
export function DPage({ title, eyebrow, subtitle, actions, below, children, scroll = true, maxWidth, padded = true, footer }: { title: string; eyebrow?: string; subtitle?: string; actions?: ReactNode; below?: ReactNode; children: ReactNode; scroll?: boolean; maxWidth?: number; padded?: boolean; footer?: ReactNode }) {
  const { colors } = useTheme();
  const header = (
    <View style={{ paddingHorizontal: 28, paddingTop: 20, paddingBottom: below ? 0 : 16, gap: 12, borderBottomWidth: below ? 0 : 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 260 }}>
          {eyebrow ? (
            <Text variant="overline" tone="tertiary" numberOfLines={1} style={{ marginBottom: 2 }}>
              {eyebrow}
            </Text>
          ) : null}
          <Text variant="title1" accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="callout" tone="secondary" style={{ marginTop: 3 }} numberOfLines={2}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {actions ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{actions}</View> : null}
      </View>
      {below}
    </View>
  );
  const body = <View style={[padded && { paddingHorizontal: 28, paddingTop: 16, paddingBottom: 40 }, maxWidth ? { maxWidth, width: '100%', alignSelf: 'center' } : null, { gap: 16 }]}>{children}</View>;
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      {scroll ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          {header}
          {body}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>
          {header}
          <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
        </View>
      )}
      {footer ? <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end', paddingHorizontal: 28, paddingVertical: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface }}>{footer}</View> : null}
    </View>
  );
}

/** White panel with optional header row. */
export function Panel({ title, subtitle, actions, children, style, padded = true, flex }: { title?: string; subtitle?: string; actions?: ReactNode; children: ReactNode; style?: StyleProp<ViewStyle>; padded?: boolean; flex?: number }) {
  const { colors } = useTheme();
  return (
    <View style={[{ backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', flex }, style]}>
      {title ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 14, paddingBottom: padded ? 4 : 12 }}>
          <View style={{ flex: 1 }}>
            <Text variant="headline">{title}</Text>
            {subtitle ? (
              <Text variant="footnote" tone="secondary">
                {subtitle}
              </Text>
            ) : null}
          </View>
          {actions}
        </View>
      ) : null}
      <View style={padded ? { padding: 16, paddingTop: title ? 10 : 16 } : undefined}>{children}</View>
    </View>
  );
}

export function KPI({ label, value, detail, tone, icon, onPress, flex = 1 }: { label: string; value: string; detail?: string; tone?: Tone; icon?: IconName; onPress?: () => void; flex?: number }) {
  const { colors } = useTheme();
  const t = tone ? toneColors(tone, colors) : null;
  return (
    <Hoverable onPress={onPress} disabled={!onPress} accessibilityLabel={`${label}: ${value}`} style={{ flex, minWidth: 170, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 6 }} hoverStyle={onPress ? { borderColor: colors.borderStrong } : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {icon ? (
          <View style={{ width: 26, height: 26, borderRadius: 7, alignItems: 'center', justifyContent: 'center', backgroundColor: t?.bg ?? colors.surfaceAlt }}>
            <Icon name={icon} size={15} color={t?.fg ?? colors.textSecondary} />
          </View>
        ) : null}
        <Text variant="footnote" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
          {label}
        </Text>
      </View>
      <Text variant="metric" color={t?.fg} numberOfLines={1}>
        {value}
      </Text>
      {detail ? (
        <Text variant="caption" tone="tertiary" numberOfLines={2}>
          {detail}
        </Text>
      ) : null}
    </Hoverable>
  );
}

/** Horizontal set of underline tabs for desktop pages. */
export function DTabs<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: string; count?: number; icon?: IconName }[]; value: T; onChange: (v: T) => void }) {
  const { colors } = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 4, borderBottomWidth: 1, borderBottomColor: colors.border, flexWrap: 'wrap' }} accessibilityRole="tablist">
      {tabs.map((t) => {
        const on = t.value === value;
        return (
          <Hoverable key={t.value} accessibilityRole="tab" selected={on} onPress={() => onChange(t.value)} style={{ paddingHorizontal: 10, paddingVertical: 9, borderBottomWidth: 2, borderBottomColor: on ? colors.accent : 'transparent', marginBottom: -1, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 0 }} hoverStyle={{ backgroundColor: 'transparent', borderBottomColor: on ? colors.accent : colors.borderStrong }}>
            {t.icon ? <Icon name={t.icon} size={15} tone={on ? 'accent' : 'tertiary'} /> : null}
            <Text variant="label" weight={on ? 'semibold' : 'medium'} tone={on ? 'primary' : 'secondary'}>
              {t.label}
            </Text>
            {t.count != null ? (
              <View style={{ minWidth: 18, paddingHorizontal: 5, height: 18, borderRadius: 9, backgroundColor: on ? colors.accentSoft : colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Text variant="caption" tone={on ? 'accent' : 'tertiary'} tabular>
                  {t.count}
                </Text>
              </View>
            ) : null}
          </Hoverable>
        );
      })}
    </View>
  );
}

export function Toolbar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }, style]}>{children}</View>;
}

/** Inline search input styled for toolbars. */
export function SearchInput({ value, onChange, placeholder = 'Search', width = 260 }: { value: string; onChange: (s: string) => void; placeholder?: string; width?: number }) {
  const { colors, isDark } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ width, height: 34, borderRadius: 8, borderWidth: 1, borderColor: focused ? colors.accent : colors.borderStrong, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, gap: 6 }}>
      <Icon name="search" size={15} tone="tertiary" />
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.textTertiary} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} style={[{ flex: 1, color: colors.text, fontSize: 13, height: 32 }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null]} keyboardAppearance={isDark ? 'dark' : 'light'} accessibilityLabel={placeholder} />
      {value ? <DButton icon="x" variant="ghost" size="sm" onPress={() => onChange('')} accessibilityLabel="Clear search" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  popover: { position: 'absolute', borderRadius: 10, borderWidth: 1, shadowOpacity: 0.16, shadowRadius: 18, shadowOffset: { width: 0, height: 8 }, elevation: 12, overflow: 'hidden' },
  dialog: { borderRadius: 14, borderWidth: 1, maxHeight: '90%', shadowOpacity: 0.22, shadowRadius: 30, shadowOffset: { width: 0, height: 14 }, overflow: 'hidden' },
  dialogHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 14, borderBottomWidth: 1 },
  dialogFooter: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, paddingHorizontal: 20, paddingVertical: 12, borderTopWidth: 1 },
});
