import { adaptive } from '@/desktop/layout';
import { StaffFacultyCalendarDesktop } from '@/desktop/screens/availability/CalendarPages';
import Mobile from '@/features/availability/StaffFacultyCalendarScreen';

export default adaptive(Mobile, StaffFacultyCalendarDesktop);
