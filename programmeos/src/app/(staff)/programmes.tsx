import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/ProgrammesDesktop';
import Mobile from '@/features/programmes/ProgrammesScreen';

export default adaptive(Mobile, Desktop);
