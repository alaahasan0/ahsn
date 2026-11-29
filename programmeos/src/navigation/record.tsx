import { router, useLocalSearchParams } from 'expo-router';
import { createContext, useContext, type ReactNode } from 'react';

/**
 * Detail screens read their record id from the route on mobile. On desktop the
 * same screens are embedded in split views and side panels (Inbox, Tasks,
 * Approvals…), where the id comes from the selection instead. `useRecordParam`
 * hides the difference so one screen serves both.
 */
type Embedded = { id: string; onClose: () => void; onSelect?: (id: string) => void };

const RecordContext = createContext<Embedded | null>(null);

export function EmbeddedRecord({ id, onClose, onSelect, children }: Embedded & { children: ReactNode }) {
  return <RecordContext.Provider value={{ id, onClose, onSelect }}>{children}</RecordContext.Provider>;
}

export function useRecordParam() {
  const embedded = useContext(RecordContext);
  const params = useLocalSearchParams<{ id: string }>();
  return {
    id: embedded?.id ?? params.id,
    embedded: !!embedded,
    /** Leave the record: closes the pane when embedded, navigates back otherwise. */
    close: () => {
      if (embedded) embedded.onClose();
      else if (router.canGoBack()) router.back();
    },
    /** Switch to another record of the same kind (e.g. after duplicating). */
    select: embedded?.onSelect,
  };
}
