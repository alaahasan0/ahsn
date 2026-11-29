import { router, usePathname, type Href } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';

import { Avatar, CountBadge, Icon, Text } from '@/components';
import { LogoMark } from '@/components/brand/Logo';
import { getFaculty, getLearner, getStaff, learnerName, unreadCount } from '@/data/selectors';
import { homeRouteFor, useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess } from '@/navigation/access';
import { useTheme } from '@/theme';

import { CommandPalette } from './CommandPalette';
import { DesktopChromeProvider, GlobalFiltersProvider, useGlobalFilters, useLayoutMode, type ProgrammeScope } from './layout';
import { activeHref, breadcrumbs, navFor, STAFF_FOOTER, type NavItem } from './nav';
import { NotificationsPanel } from './NotificationsPanel';
import { DButton, Dropdown, Hoverable, MenuList, SelectMenu, type MenuItem } from './ui';

/**
 * Desktop application frame: persistent sidebar, top bar (breadcrumbs, global search,
 * global filter, create, notifications, theme, role/profile) and the main workspace.
 * Navigation is role-appropriate for staff, faculty and learners.
 */
export function DesktopShell({ children }: { children: ReactNode }) {
  const { tier } = useLayoutMode();
  const [collapsed, setCollapsed] = useState<boolean | null>(null);
  const isCollapsed = collapsed ?? tier === 'tablet';
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const { colors } = useTheme();

  // ⌘K / Ctrl+K opens global search; "/" too when not typing.
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const h = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.tagName === 'INPUT' || (e.target as HTMLElement | null)?.tagName === 'TEXTAREA';
      if ((e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setPaletteOpen(true);
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  return (
    <GlobalFiltersProvider>
      <DesktopChromeProvider value={{ inShell: true }}>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: colors.background }}>
          <Sidebar collapsed={isCollapsed} onToggle={() => setCollapsed(!isCollapsed)} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <TopBar onSearch={() => setPaletteOpen(true)} onNotifications={() => setNotifOpen(true)} />
            <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
          </View>
        </View>
        <CommandPalette visible={paletteOpen} onClose={() => setPaletteOpen(false)} />
        <NotificationsPanel visible={notifOpen} onClose={() => setNotifOpen(false)} />
      </DesktopChromeProvider>
    </GlobalFiltersProvider>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────

function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const { colors } = useTheme();
  const db = useDB();
  const { mode, role, userId } = useSession();
  const pathname = usePathname();
  const active = activeHref(pathname, mode);
  const sections = navFor(mode);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const width = collapsed ? 64 : 244;
  const experience = mode === 'faculty' ? 'Faculty' : mode === 'learner' ? 'Learner' : 'Operations';

  const renderItem = (item: NavItem, depth = 0) => {
    const locked = mode === 'staff' && item.module ? !canAccess(role, item.module) : false;
    const childActive = item.children?.some((c) => c.href === active);
    const isActive = active === item.href && !item.children;
    const expanded = item.children ? (open[item.href] ?? childActive ?? false) : false;
    const badge = item.badge?.(db, userId) ?? 0;
    return (
      <View key={item.label + depth}>
        <Hoverable
          onPress={() => {
            if (item.children && !collapsed) setOpen((s) => ({ ...s, [item.href]: !expanded }));
            else router.navigate(item.href as Href);
          }}
          accessibilityRole="link"
          accessibilityLabel={`${item.label}${badge ? `, ${badge}` : ''}${locked ? ', restricted' : ''}`}
          selected={isActive}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 34, paddingLeft: collapsed ? 0 : 10 + depth * 18, paddingRight: 8, justifyContent: collapsed ? 'center' : 'flex-start', borderRadius: 8, marginHorizontal: 8, backgroundColor: isActive ? colors.accentSoft : undefined }}
          hoverStyle={{ backgroundColor: isActive ? colors.accentSoftStrong : colors.surfacePressed }}>
          <View>
            <Icon name={item.icon} size={depth ? 15 : 18} color={isActive || childActive ? colors.accentText : colors.textSecondary} strokeWidth={isActive ? 2.2 : 1.9} />
            {collapsed && badge ? <View style={{ position: 'absolute', top: -6, right: -10 }}><CountBadge count={badge} /></View> : null}
          </View>
          {!collapsed ? (
            <>
              <Text variant="label" weight={isActive || childActive ? 'semibold' : 'medium'} color={isActive ? colors.accentText : colors.text} numberOfLines={1} style={{ flex: 1 }}>
                {item.label}
              </Text>
              {locked ? <Icon name="lock" size={13} tone="tertiary" /> : null}
              {badge ? <CountBadge count={badge} tone={item.href === '/approvals' ? 'warning' : 'danger'} /> : null}
              {item.children ? <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size={14} tone="tertiary" /> : null}
            </>
          ) : null}
        </Hoverable>
        {expanded && !collapsed ? item.children!.map((c) => renderItem(c, depth + 1)) : null}
      </View>
    );
  };

  return (
    <View style={{ width, borderRightWidth: 1, borderRightColor: colors.border, backgroundColor: colors.surface }} accessibilityRole="navigation">
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: collapsed ? 0 : 16, justifyContent: collapsed ? 'center' : 'flex-start', borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <LogoMark size={28} />
        {!collapsed ? (
          <View style={{ flex: 1 }}>
            <Text variant="headline" weight="bold" numberOfLines={1}>
              Programme<Text variant="headline" weight="bold" color={colors.accentText}>OS</Text>
            </Text>
            <Text variant="caption" tone="tertiary" numberOfLines={1}>
              {db.organization.name} · {experience}
            </Text>
          </View>
        ) : null}
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingVertical: 10, gap: 14 }}>
        {sections.map((s, i) => (
          <View key={s.title ?? i} style={{ gap: 2 }}>
            {s.title && !collapsed ? (
              <Text variant="overline" tone="tertiary" style={{ paddingHorizontal: 18, marginBottom: 4 }}>
                {s.title}
              </Text>
            ) : s.title ? (
              <View style={{ height: 1, backgroundColor: colors.separator, marginHorizontal: 14, marginBottom: 6 }} />
            ) : null}
            {s.items.map((it) => renderItem(it))}
          </View>
        ))}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 8, gap: 2 }}>
        {mode === 'staff' ? STAFF_FOOTER.map((it) => renderItem(it)) : null}
        <Hoverable onPress={onToggle} accessibilityLabel={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, height: 34, paddingLeft: collapsed ? 0 : 10, justifyContent: collapsed ? 'center' : 'flex-start', borderRadius: 8, marginHorizontal: 8 }}>
          <Icon name={collapsed ? 'chevrons-up-down' : 'chevron-left'} size={16} tone="tertiary" />
          {!collapsed ? (
            <Text variant="label" tone="tertiary">
              Collapse
            </Text>
          ) : null}
        </Hoverable>
      </View>
    </View>
  );
}

// ─── Top bar ──────────────────────────────────────────────────────────────────

function TopBar({ onSearch, onNotifications }: { onSearch: () => void; onNotifications: () => void }) {
  const { colors, isDark } = useTheme();
  const db = useDB();
  const session = useSession();
  const pathname = usePathname();
  const { scope, setScope } = useGlobalFilters();
  const { tier } = useLayoutMode();
  const crumbs = breadcrumbs(pathname, session.mode, db);
  const unread = session.mode === 'staff' ? unreadCount(db, 'staff') : unreadCount(db, session.mode, session.userId);

  const createItems: MenuItem[] = [
    { label: 'Programme', icon: 'layers', onPress: () => router.push('/programme/new') },
    { label: 'Task', icon: 'square-check-big', onPress: () => router.push('/task/new') },
    { label: 'Session', icon: 'calendar-plus', onPress: () => router.push('/session/new') },
    { label: 'Tentative faculty hold', icon: 'hourglass', onPress: () => router.push('/faculty-booking/new') },
    { label: 'Hotel booking', icon: 'hotel', onPress: () => router.push('/hotel-booking/new') },
    { label: 'Expense', icon: 'receipt', onPress: () => router.push('/expense/new') },
    { label: 'Upload document', icon: 'file-up', onPress: () => router.push('/document/upload') },
  ];

  const me = session.mode === 'faculty' ? getFaculty(db, session.userId) : undefined;
  const learner = session.mode === 'learner' ? getLearner(db, session.userId) : undefined;
  const staff = session.mode === 'staff' ? getStaff(db, session.userId) : undefined;
  const name = staff?.name ?? (me ? `${me.honorific} ${me.name}` : learner ? learnerName(learner) : '');
  const hue = staff?.avatarHue ?? me?.avatarHue ?? learner?.avatarHue;
  const roleLabel = session.mode === 'staff' ? db.roles.find((r) => r.key === session.role)?.label : session.mode === 'faculty' ? 'Faculty' : 'Learner';

  const profileItems: MenuItem[] = [
    { label: name, detail: roleLabel, header: true },
    { label: 'Previewing as', header: true },
    { label: 'Internal staff…', icon: 'briefcase', detail: 'Choose one of ten roles', onPress: () => router.push('/role-switcher') },
    { label: 'Faculty experience', icon: 'presentation', detail: 'Prof. Elena Vasquez', selected: session.mode === 'faculty', onPress: () => { session.switchMode('faculty'); router.replace(homeRouteFor('faculty')); } },
    { label: 'Learner experience', icon: 'graduation-cap', detail: 'Mariam Al Khatib', selected: session.mode === 'learner', onPress: () => { session.switchMode('learner'); router.replace(homeRouteFor('learner')); } },
    { label: '', divider: true },
    { label: isDark ? 'Light theme' : 'Dark theme', icon: isDark ? 'sun' : 'moon', onPress: () => session.setPreference('themePreference', isDark ? 'light' : 'dark') },
    { label: 'Settings', icon: 'settings', onPress: () => router.push('/settings') },
    { label: 'Sign out', icon: 'log-out', onPress: () => { session.signOut(); router.replace('/welcome'); } },
  ];

  return (
    <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 20, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }} accessibilityRole="header">
        {crumbs.map((c, i) => (
          <View key={`${c.label}${i}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: i === crumbs.length - 1 ? 1 : 0, minWidth: 0 }}>
            {i ? <Icon name="chevron-right" size={13} tone="tertiary" /> : null}
            {c.href && i < crumbs.length - 1 ? (
              <Hoverable onPress={() => router.navigate(c.href as Href)} accessibilityRole="link" style={{ borderRadius: 4, paddingHorizontal: 2 }} hoverStyle={{ backgroundColor: 'transparent' }}>
                {({ hovered }) => (
                  <Text variant="footnote" tone={hovered ? 'accent' : 'secondary'} numberOfLines={1}>
                    {c.label}
                  </Text>
                )}
              </Hoverable>
            ) : (
              <Text variant="footnote" weight="semibold" numberOfLines={1}>
                {c.label}
              </Text>
            )}
          </View>
        ))}
      </View>
      <Hoverable onPress={onSearch} accessibilityLabel="Search (Ctrl+K)" style={{ width: tier === 'tablet' ? 180 : 300, height: 34, borderRadius: 8, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.background, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10 }}>
        <Icon name="search" size={15} tone="tertiary" />
        <Text variant="footnote" tone="tertiary" style={{ flex: 1 }} numberOfLines={1}>
          Search programmes, people…
        </Text>
        {tier !== 'tablet' ? (
          <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 4, paddingHorizontal: 5 }}>
            <Text variant="caption" tone="tertiary">
              Ctrl K
            </Text>
          </View>
        ) : null}
      </Hoverable>
      {session.mode === 'staff' && tier !== 'tablet' ? (
        <SelectMenu<ProgrammeScope>
          label="Scope"
          icon="list-filter"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'All programmes', detail: 'Every programme in the portfolio' },
            { value: 'mine', label: 'My programmes', detail: 'Where I am the programme manager' },
            { value: 'upcoming', label: 'Next 90 days', detail: 'Starting or running soon' },
          ]}
        />
      ) : null}
      {session.mode === 'staff' ? (
        <Dropdown width={240} align="right" trigger={(open) => <DButton label={tier === 'tablet' ? undefined : 'Create'} icon="plus" variant="primary" onPress={open} accessibilityLabel="Create" />}>
          {(close) => <MenuList items={createItems} onDone={close} />}
        </Dropdown>
      ) : null}
      <View>
        <DButton icon="bell" variant="ghost" onPress={onNotifications} accessibilityLabel={`Notifications${unread ? `, ${unread} unread` : ''}`} />
        {unread ? <View style={{ position: 'absolute', top: -2, right: -4 }} pointerEvents="none"><CountBadge count={unread} /></View> : null}
      </View>
      <DButton icon={isDark ? 'sun' : 'moon'} variant="ghost" onPress={() => session.setPreference('themePreference', isDark ? 'light' : 'dark')} accessibilityLabel={isDark ? 'Switch to light theme' : 'Switch to dark theme'} />
      <Dropdown
        width={270}
        align="right"
        trigger={(open) => (
          <Hoverable onPress={open} accessibilityLabel={`Account: ${name}, ${roleLabel}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingVertical: 4, borderRadius: 8 }}>
            <Avatar name={name} hue={hue} size={28} />
            {tier !== 'tablet' ? (
              <View style={{ maxWidth: 150 }}>
                <Text variant="footnote" weight="semibold" numberOfLines={1}>
                  {name}
                </Text>
                <Text variant="caption" tone="tertiary" numberOfLines={1}>
                  {roleLabel}
                </Text>
              </View>
            ) : null}
            <Icon name="chevron-down" size={14} tone="tertiary" />
          </Hoverable>
        )}>
        {(close) => <MenuList items={profileItems} onDone={close} />}
      </Dropdown>
    </View>
  );
}

