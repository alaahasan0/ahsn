import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/faculty/FacultyCalendarPage';
import Mobile from '@/features/faculty-mode/FacultyCalendarScreen';

export default adaptive(Mobile, Desktop);
