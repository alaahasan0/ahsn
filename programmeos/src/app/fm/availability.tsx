import { adaptive } from '@/desktop/layout';
import { FacultyCalendarDesktop } from '@/desktop/screens/availability/CalendarPages';
import { FacultyAvailabilityRoute } from '@/features/faculty-mode/FacultyCalendarScreen';

export default adaptive(FacultyAvailabilityRoute, FacultyCalendarDesktop);
