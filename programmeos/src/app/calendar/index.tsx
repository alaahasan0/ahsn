import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/CalendarDesktop';
import Mobile from '@/features/scheduling/CalendarScreen';

export default adaptive(Mobile, Desktop);
