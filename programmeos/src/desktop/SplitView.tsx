import type { ReactNode } from 'react';
import { View } from 'react-native';

import { EmbeddedRecord } from '@/navigation/record';
import { useTheme } from '@/theme';

import { DesktopChromeProvider, useLayoutMode } from './layout';
import { useEscape } from './ui';

/**
 * List + detail split screen. The detail pane appears beside the list when a record is
 * selected (Esc closes it). On tablet widths the pane overlays the list instead.
 */
export function SplitView({ list, detail, onCloseDetail, detailWidth = 520 }: { list: ReactNode; detail?: ReactNode; onCloseDetail: () => void; detailWidth?: number }) {
  const { colors } = useTheme();
  const { tier } = useLayoutMode();
  useEscape(!!detail, onCloseDetail);
  const overlay = tier === 'tablet';
  return (
    <View style={{ flex: 1, flexDirection: 'row', minHeight: 0 }}>
      <View style={{ flex: 1, minWidth: 0 }}>{list}</View>
      {detail ? (
        <View
          style={[
            { width: overlay ? '100%' : detailWidth, maxWidth: overlay ? undefined : '55%', borderLeftWidth: 1, borderLeftColor: colors.border, backgroundColor: colors.background },
            overlay ? { position: 'absolute', top: 0, bottom: 0, right: 0 } : null,
          ]}>
          {detail}
        </View>
      ) : null}
    </View>
  );
}

/** Embeds a shared detail screen (which reads its id via useRecordParam) in a pane. */
export function RecordPane({ id, onClose, onSelect, children }: { id: string; onClose: () => void; onSelect?: (id: string) => void; children: ReactNode }) {
  return (
    <EmbeddedRecord id={id} onClose={onClose} onSelect={onSelect}>
      <DesktopChromeProvider value={{ compactHeader: true, onClose }}>{children}</DesktopChromeProvider>
    </EmbeddedRecord>
  );
}
