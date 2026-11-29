import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/FacultyDirectoryDesktop';
import Mobile from '@/features/faculty/FacultyDirectoryScreen';

export default adaptive(Mobile, Desktop);
