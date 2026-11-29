import { router, type Href } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';

import { Icon, Text, type IconName } from '@/components';
import { facultyName, learnerName } from '@/data/selectors';
import { useSession } from '@/data/session';
import { useDB } from '@/data/store';
import { canAccess } from '@/navigation/access';
import { useTheme } from '@/theme';
import { searchMatch } from '@/utils/format';

import { navFor } from './nav';
import { Hoverable } from './ui';

type Result = { key: string; group: string; title: string; subtitle?: string; icon: IconName; href: string };

/**
 * Global search (Ctrl/⌘K): pages, programmes, faculty, learners, clients and tasks the active
 * role can see. Arrow keys move, Enter opens, Esc closes.
 */
export function CommandPalette({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return visible ? <PaletteBody onClose={onClose} /> : null;
}

function PaletteBody({ onClose }: { onClose: () => void }) {
  const visible = true;
  const db = useDB();
  const { mode, role, userId } = useSession();
  const { colors, isDark } = useTheme();
  const [q, setQ] = useState('');
  const [index, setIndex] = useState(0);
  const input = useRef<TextInputInstance>(null);

  const results = useMemo<Result[]>(() => {
    const out: Result[] = [];
    const pages = navFor(mode).flatMap((s) => s.items.flatMap((i) => [i, ...(i.children ?? [])]));
    for (const p of pages) if (searchMatch(q, p.label) && (mode !== 'staff' || !p.module || canAccess(role, p.module))) out.push({ key: `page-${p.href}-${p.label}`, group: 'Pages', title: p.label, icon: p.icon, href: p.href });
    if (mode === 'staff') {
      for (const p of db.programmes) if (q && searchMatch(q, p.name, p.shortName, p.code)) out.push({ key: p.id, group: 'Programmes', title: p.name, subtitle: `${p.code} · ${p.location}`, icon: 'layers', href: `/programme/${p.id}` });
      for (const f of db.faculty) if (q && searchMatch(q, f.name, ...f.expertise, f.location)) out.push({ key: f.id, group: 'Faculty', title: facultyName(f), subtitle: `${f.title} · ${f.location}`, icon: 'user-round', href: `/faculty/${f.id}` });
      for (const l of db.learners) if (q && searchMatch(q, l.firstName, l.lastName, l.organisation)) out.push({ key: l.id, group: 'Learners', title: learnerName(l), subtitle: `${l.jobTitle} · ${l.organisation}`, icon: 'graduation-cap', href: `/learner/${l.id}` });
      if (canAccess(role, 'clients')) for (const c of db.clients) if (q && searchMatch(q, c.name, c.shortName, c.sector)) out.push({ key: c.id, group: 'Clients', title: c.name, subtitle: c.sector, icon: 'building-2', href: `/client/${c.id}` });
      for (const t of db.tasks) if (q && searchMatch(q, t.title)) out.push({ key: t.id, group: 'Tasks', title: t.title, subtitle: t.ownerId === userId ? 'Assigned to you' : undefined, icon: 'square-check-big', href: `/task/${t.id}` });
    }
    return out.slice(0, 40);
  }, [db, q, mode, role, userId]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setIndex((i) => Math.min(results.length - 1, i + 1));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'Enter' && results[index]) {
        e.preventDefault();
        onClose();
        router.navigate(results[index].href as Href);
      }
    };
    // Capture phase: the focused search field handles Enter itself and can stop it bubbling.
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [visible, results, index, onClose]);

  let lastGroup = '';
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay, alignItems: 'center', paddingTop: 90 }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close search" />
        <View accessibilityViewIsModal style={{ width: 620, maxWidth: '92%', maxHeight: '70%', borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceRaised, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, height: 52, borderBottomWidth: 1, borderBottomColor: colors.separator }}>
            <Icon name="search" size={18} tone="tertiary" />
            <TextInput
              ref={input}
              autoFocus
              value={q}
              onChangeText={(t) => {
                setQ(t);
                setIndex(0);
              }}
              placeholder="Search pages, programmes, faculty, learners, clients, tasks"
              placeholderTextColor={colors.textTertiary}
              style={[{ flex: 1, fontSize: 15, color: colors.text, height: 50 }, Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null]}
              keyboardAppearance={isDark ? 'dark' : 'light'}
              accessibilityLabel="Search"
            />
            <Text variant="caption" tone="tertiary">
              Esc
            </Text>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingVertical: 6 }}>
            {results.length ? (
              results.map((r, i) => {
                const header = r.group !== lastGroup;
                lastGroup = r.group;
                return (
                  <View key={r.key}>
                    {header ? (
                      <Text variant="overline" tone="tertiary" style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4 }}>
                        {r.group}
                      </Text>
                    ) : null}
                    <Hoverable
                      onPress={() => {
                        onClose();
                        router.navigate(r.href as Href);
                      }}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 9, marginHorizontal: 6, borderRadius: 8, backgroundColor: i === index ? colors.accentSoft : undefined }}
                      hoverStyle={{ backgroundColor: colors.accentSoft }}
                      accessibilityLabel={`${r.group}: ${r.title}`}>
                      <Icon name={r.icon} size={16} tone={i === index ? 'accent' : 'secondary'} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text variant="callout" numberOfLines={1}>
                          {r.title}
                        </Text>
                        {r.subtitle ? (
                          <Text variant="caption" tone="tertiary" numberOfLines={1}>
                            {r.subtitle}
                          </Text>
                        ) : null}
                      </View>
                      {i === index ? <Icon name="arrow-right" size={14} tone="accent" /> : null}
                    </Hoverable>
                  </View>
                );
              })
            ) : (
              <Text tone="secondary" style={{ padding: 20 }} align="center">
                No results for “{q}”.
              </Text>
            )}
          </ScrollView>
          <View style={{ flexDirection: 'row', gap: 16, paddingHorizontal: 16, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.separator }}>
            <Text variant="caption" tone="tertiary">↑↓ to move</Text>
            <Text variant="caption" tone="tertiary">Enter to open</Text>
            <Text variant="caption" tone="tertiary">Esc to close</Text>
          </View>
        </View>
      </View>
    </Modal>
  );
}
