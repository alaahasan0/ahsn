import { createContext, useContext, useState, type ComponentType, type ReactNode } from 'react';
import { Platform, useWindowDimensions } from 'react-native';

/**
 * Platform layout selection.
 *
 * The web app gets a dedicated desktop experience from 768 px up (tablet, laptop, desktop).
 * Phones, native iOS/Android and narrow browser windows keep the mobile experience. Both read
 * the same store, roles and domain logic; only layout and interaction differ.
 */
export type LayoutTier = 'tablet' | 'laptop' | 'desktop';

export const DESKTOP_MIN = 768;

export function useLayoutMode() {
  const { width, height } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= DESKTOP_MIN;
  const tier: LayoutTier = width >= 1440 ? 'desktop' : width >= 1280 ? 'laptop' : 'tablet';
  return { desktop, tier, width, height };
}

/** Render a dedicated desktop component on wide web, the mobile one everywhere else. */
export function adaptive<P extends object>(Mobile: ComponentType<P>, Desktop: ComponentType<P>) {
  function Adaptive(props: P) {
    const { desktop } = useLayoutMode();
    return desktop ? <Desktop {...props} /> : <Mobile {...props} />;
  }
  return Adaptive;
}

// ─── Context provided by the desktop shell ────────────────────────────────────

export type DesktopChrome = {
  /** True inside the desktop shell (mobile screens render in a desktop page frame). */
  inShell: boolean;
  /** Inside a workspace that already shows the page title (e.g. programme tabs). */
  compactHeader: boolean;
  /** Hide the eyebrow line (the workspace header already names the record). */
  hideEyebrow: boolean;
  /** Embedded in a split view or side panel: the header shows a close button that calls this. */
  onClose?: () => void;
};

const DesktopContext = createContext<DesktopChrome>({ inShell: false, compactHeader: false, hideEyebrow: false });

export function DesktopChromeProvider({ value, children }: { value: Partial<DesktopChrome>; children: ReactNode }) {
  const parent = useContext(DesktopContext);
  return <DesktopContext.Provider value={{ ...parent, ...value }}>{children}</DesktopContext.Provider>;
}

export function useDesktopChrome() {
  return useContext(DesktopContext);
}

// ─── Global filters (top bar) ─────────────────────────────────────────────────

export type ProgrammeScope = 'all' | 'mine' | 'upcoming';

type GlobalFilters = { scope: ProgrammeScope; setScope: (s: ProgrammeScope) => void };

const FiltersContext = createContext<GlobalFilters>({ scope: 'all', setScope: () => {} });

export function GlobalFiltersProvider({ children }: { children: ReactNode }) {
  const [scope, setScope] = useState<ProgrammeScope>('all');
  return <FiltersContext.Provider value={{ scope, setScope }}>{children}</FiltersContext.Provider>;
}

export function useGlobalFilters() {
  return useContext(FiltersContext);
}
