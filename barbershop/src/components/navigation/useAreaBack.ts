import { router, usePathname } from 'expo-router';
import { useCallback } from 'react';

/**
 * Back action for the root screens of the owner and barber tab areas, which have no
 * screen underneath them in the stack:
 * - a secondary tab (Calendar, Bookings, …) goes back to that area's home tab;
 * - the home tab leaves the area for the welcome screen (where the experience is chosen).
 */
export function useAreaBack() {
  const pathname = usePathname();
  return useCallback(() => {
    const area = pathname.startsWith('/barber') ? '/barber' : '/owner';
    if (pathname === area || pathname === `${area}/`) router.replace('/welcome');
    else router.navigate(area);
  }, [pathname]);
}
