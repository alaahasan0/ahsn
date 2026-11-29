import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Avatar, Checkbox, DateField, Icon, RestrictedState, Text, TextField, TimeField } from '@/components';
import { availabilityOutlook, resolveDay } from '@/data/availability';
import type { FacultyBooking } from '@/data/models';
import { facultyName } from '@/data/selectors';
import { useTheme } from '@/theme';
import { addDays, convertZone, DEMO_TODAY, formatDate, formatRange, parseDate, tzAbbr, WEEKDAYS_SHORT, weekday } from '@/utils/dates';
import { searchMatch } from '@/utils/format';

import { useBookingPermissions } from '../../../features/availability/bookingUi';
import { useHoldForm } from '../../../features/availability/CreateHoldScreen';
import { AVAILABILITY_ICON, AvailabilityBadge, ConflictCard } from '../../../features/availability/visuals';
import { DButton, DPage, DTabs, Hoverable, Panel, SearchInput, SelectMenu } from '../../ui';

const ROLES: FacultyBooking['role'][] = ['Lead Faculty', 'Faculty', 'Guest Speaker', 'Coach'];

/**
 * Desktop: create a Tentative Hold with the checks beside the form — availability across the
 * programme dates, local-time conversion and every conflict, resolved explicitly before saving.
 */
export default function CreateHoldDesktop() {
  const { db, facultyId, setFacultyId, programmes, programmeId, setProgrammeId, role, setRole, mode, setMode, p, f, programmeDays, days, setDays, start, setStart, end, setEnd, delivery, setDelivery, sessionIds, setSessionIds, expires, setExpires, notes, setNotes, accepted, setAccepted, reason, setReason, sessions, slots, conflicts, blocking, warnings, infos, timeOk, canSave, save } = useHoldForm();
  const perms = useBookingPermissions();
  const { colors } = useTheme();
  const [q, setQ] = useState('');
  if (!perms.manage) return <DPage title="New tentative hold"><RestrictedState module="Faculty bookings" /></DPage>;
  const candidates = db.faculty.filter((x) => searchMatch(q, x.name, x.location, ...x.expertise));

  return (
    <DPage
      title="New tentative hold"
      subtitle="Reserve a faculty member while the client decides. It appears on their calendar as a hold, never as a confirmed booking."
      actions={<DButton label="Cancel" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/faculty/assignments'))} />}>
      <View style={{ flexDirection: 'row', gap: 16, alignItems: 'flex-start' }}>
        <View style={{ flex: 1, gap: 16, minWidth: 0 }}>
          <Panel title="1 · Faculty member" subtitle={f ? `${facultyName(f)} · ${f.location} · ${tzAbbr(f.timeZone)}` : 'Choose who to hold'} actions={<SearchInput value={q} onChange={setQ} placeholder="Filter faculty" width={220} />}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {candidates.map((x) => {
                const on = x.id === facultyId;
                const o = availabilityOutlook(db, x, p?.startDate ?? DEMO_TODAY, p ? Math.max(7, programmeDays.length) : 30);
                return (
                  <Hoverable key={x.id} onPress={() => setFacultyId(x.id)} selected={on} accessibilityLabel={`${facultyName(x)}, ${o.label}`} style={{ width: 236, flexDirection: 'row', gap: 10, alignItems: 'center', padding: 10, borderRadius: 10, borderWidth: on ? 2 : 1, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : colors.surface }}>
                    <Avatar name={x.name} hue={x.avatarHue} initials={x.initials} size={32} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text variant="footnote" weight="semibold" numberOfLines={1}>
                        {facultyName(x)}
                      </Text>
                      <Text variant="caption" tone="tertiary" numberOfLines={1}>
                        {x.expertise[0]} · {o.label}
                        {p ? ' for these dates' : ''}
                      </Text>
                    </View>
                  </Hoverable>
                );
              })}
            </View>
          </Panel>

          <Panel title="2 · Programme & role">
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <SelectMenu
                label="Programme"
                value={programmeId ?? ''}
                width={380}
                onChange={(v) => {
                  setProgrammeId(v);
                  setDays([]);
                  setSessionIds([]);
                  const np = db.programmes.find((x) => x.id === v);
                  setExpires(np?.clientDecisionDue ?? addDays(DEMO_TODAY, 14));
                  setDelivery(np?.deliveryMode === 'Virtual' ? 'remote' : 'in_person');
                }}
                options={[...(programmeId ? [] : [{ value: '', label: 'Choose…' }]), ...programmes.map((x) => ({ value: x.id, label: x.name, detail: `${x.code} · ${formatRange(x.startDate, x.endDate)} · ${x.status.commercial}` }))]}
              />
              <SelectMenu<FacultyBooking['role']> label="Role" value={role} onChange={setRole} options={ROLES.map((r) => ({ value: r, label: r }))} />
              {p?.clientDecisionDue ? (
                <Text variant="footnote" tone="secondary">
                  Client decision expected {formatDate(p.clientDecisionDue)} · {p.status.commercial}
                </Text>
              ) : null}
            </View>
          </Panel>

          {p ? (
            <Panel title="3 · Dates & times" subtitle={`Programme time · ${p.location} (${tzAbbr(p.timeZone, p.startDate)})`}>
              <View style={{ gap: 14 }}>
                <DTabs value={mode} onChange={setMode} tabs={[{ value: 'days', label: 'Days & hours' }, { value: 'sessions', label: 'Sessions', count: sessions.length }]} />
                {mode === 'days' ? (
                  <>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {programmeDays.map((d) => {
                        const on = days.includes(d);
                        const day = f ? resolveDay(db, f, d) : null;
                        return (
                          <Hoverable key={d} onPress={() => setDays(on ? days.filter((x) => x !== d) : [...days, d])} selected={on} accessibilityRole="checkbox" accessibilityLabel={`${formatDate(d, { weekday: true })}${day ? `, ${day.status}` : ''}`} style={{ width: 92, padding: 8, borderRadius: 10, borderWidth: on ? 2 : 1, borderColor: on ? colors.accent : colors.border, backgroundColor: on ? colors.accentSoft : colors.surface, gap: 4 }}>
                            <Text variant="caption" tone="tertiary">
                              {WEEKDAYS_SHORT[weekday(d)]}
                            </Text>
                            <Text variant="label" weight="semibold">
                              {parseDate(d).day} {formatDate(d, { year: false }).split(' ')[1]}
                            </Text>
                            {day ? (
                              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                                <Icon name={AVAILABILITY_ICON[day.status]} size={11} tone={day.status === 'unavailable' ? 'danger' : day.status === 'tentative' ? 'warning' : day.status === 'undeclared' ? 'tertiary' : 'success'} />
                                <Text variant="caption" tone="tertiary" style={{ fontSize: 9.5 }} numberOfLines={1}>
                                  {day.status === 'undeclared' ? 'Not declared' : day.status === 'partial' ? 'Partly' : day.status === 'tentative' ? 'Tentative' : day.status === 'unavailable' ? 'Unavailable' : 'Available'}
                                </Text>
                              </View>
                            ) : null}
                          </Hoverable>
                        );
                      })}
                    </View>
                    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-end' }}>
                      <TimeField label="From" value={start} onChange={setStart} zoneLabel={tzAbbr(p.timeZone, p.startDate)} style={{ width: 180 }} />
                      <TimeField label="To" value={end} onChange={setEnd} zoneLabel={tzAbbr(p.timeZone, p.startDate)} style={{ width: 180 }} />
                      <SelectMenu<'in_person' | 'remote'> label="Delivery" value={delivery} onChange={setDelivery} options={[{ value: 'in_person', label: 'In person', detail: 'Faculty travels — checked by date' }, { value: 'remote', label: 'Remote', detail: 'From home — exact hours and time zone checked' }]} width={300} />
                    </View>
                    {!timeOk ? <Text variant="footnote" tone="danger">End time must be after the start time.</Text> : null}
                  </>
                ) : sessions.length ? (
                  <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10 }}>
                    {sessions.map((s, i) => {
                      const on = sessionIds.includes(s.id);
                      return (
                        <Hoverable key={s.id} onPress={() => setSessionIds(on ? sessionIds.filter((x) => x !== s.id) : [...sessionIds, s.id])} accessibilityRole="checkbox" selected={on} accessibilityLabel={s.title} style={{ flexDirection: 'row', gap: 10, alignItems: 'center', padding: 10, borderTopWidth: i ? 1 : 0, borderTopColor: colors.separator }}>
                          <Checkbox checked={on} tone="accent" size={18} />
                          <Text variant="footnote" weight="semibold" style={{ flex: 1 }} numberOfLines={1}>
                            {s.title}
                          </Text>
                          <Text variant="footnote" tone="secondary">
                            {formatDate(s.date, { weekday: true, year: false })} · {s.start}–{s.end} {tzAbbr(s.timeZone, s.date)} · {s.deliveryMode}
                          </Text>
                        </Hoverable>
                      );
                    })}
                  </View>
                ) : (
                  <Text tone="secondary">No sessions scheduled yet — reserve days and hours instead.</Text>
                )}
              </View>
            </Panel>
          ) : null}

          <Panel title="4 · Hold details">
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
              <DateField label="Hold expires (optional)" value={expires} onChange={setExpires} minDate={addDays(DEMO_TODAY, 1)} helper="The team is reminded to extend or release the hold after this date" style={{ width: 300 }} />
              <View style={{ flex: 1 }}>
                <TextField label="Internal notes (staff only)" value={notes} onChangeText={setNotes} placeholder="Context for the team — never shown to the faculty member" multiline />
              </View>
            </View>
          </Panel>
        </View>

        {/* Live checks */}
        <View style={{ width: 380, gap: 12 }}>
          <Panel title="Checks" subtitle="Updates as you change the form">
            <View style={{ gap: 10 }}>
              {!f || !p ? <Text tone="secondary">Choose a faculty member and a programme.</Text> : !slots.length ? <Text tone="secondary">Choose dates or sessions to check availability.</Text> : null}
              {f && slots.length ? (
                <View style={{ gap: 6 }}>
                  <Text variant="caption" tone="tertiary" style={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>
                    {f.name.split(' ')[0]}’s local time ({f.location.split(',')[0]})
                  </Text>
                  {slots.slice(0, 8).map((s) => {
                    const a = convertZone(s.date, s.start, s.timeZone, f.timeZone);
                    const e = convertZone(s.date, s.end, s.timeZone, f.timeZone);
                    const day = resolveDay(db, f, s.delivery === 'remote' ? a.date : s.date);
                    return (
                      <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                        <Text variant="footnote" style={{ flex: 1 }}>
                          {formatDate(s.date, { weekday: true, year: false })} {s.start}–{s.end} → {a.time}–{e.time} {a.abbr}
                        </Text>
                        <AvailabilityBadge status={day.status} />
                      </View>
                    );
                  })}
                </View>
              ) : null}
              {f && p && slots.length && !conflicts.length ? (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                  <Icon name="circle-check" size={18} tone="success" />
                  <Text variant="callout" style={{ flex: 1 }}>
                    No conflicts with availability, other bookings or time zones.
                  </Text>
                </View>
              ) : null}
              {blocking.map((c) => (
                <ConflictCard key={c.id} conflict={c} compact />
              ))}
              {blocking.length ? <Text variant="footnote" tone="danger">A hold can’t overlap a confirmed booking. Change the dates or the other booking first.</Text> : null}
              {warnings.map((c) => (
                <View key={c.id} style={{ gap: 6 }}>
                  <ConflictCard conflict={c} compact />
                  <Hoverable onPress={() => setAccepted((s) => ({ ...s, [c.id]: !s[c.id] }))} accessibilityRole="checkbox" selected={!!accepted[c.id]} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', borderRadius: 6, padding: 4 }}>
                    <Checkbox checked={!!accepted[c.id]} tone="accent" size={18} />
                    <Text variant="footnote" style={{ flex: 1 }}>
                      {c.kind === 'tentative_booking' ? 'Keep both holds and flag for internal review' : 'Reviewed — create the hold anyway'}
                    </Text>
                  </Hoverable>
                </View>
              ))}
              {warnings.length ? <TextField label="Reason (recorded in the booking history)" value={reason} onChangeText={setReason} placeholder="Why this is acceptable" multiline /> : null}
              {infos.map((c) => (
                <ConflictCard key={c.id} conflict={c} compact />
              ))}
              <DButton label="Create tentative hold" icon="hourglass" variant="primary" disabled={!canSave} onPress={save} />
              <Text variant="caption" tone="tertiary">
                {f ? `${f.honorific} ${f.name.split(' ').slice(-1)[0]} is notified.` : 'The faculty member is notified.'} Their declared availability is not changed.
              </Text>
            </View>
          </Panel>
        </View>
      </View>
    </DPage>
  );
}

