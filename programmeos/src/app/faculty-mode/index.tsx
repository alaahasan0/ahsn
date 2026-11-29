import { adaptive } from '@/desktop/layout';
import { FacultyDashboardDesktop } from '@/desktop/screens/persona/PersonaDesktop';
import Mobile from '@/features/faculty-mode/FacultyHomeScreen';

export default adaptive(Mobile, FacultyDashboardDesktop);
