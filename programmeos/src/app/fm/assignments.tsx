import { adaptive } from '@/desktop/layout';
import { FacultyAssignmentsDesktop } from '@/desktop/screens/persona/PersonaDesktop';
import Mobile from '@/features/faculty-mode/FacultyAssignmentsScreen';

export default adaptive(Mobile, FacultyAssignmentsDesktop);
