import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/AssignmentsDesktop';
import Mobile from '@/features/availability/BookingsScreen';

export default adaptive(Mobile, Desktop);
