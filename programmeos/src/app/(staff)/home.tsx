import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/DashboardDesktop';
import Mobile from '@/features/home/HomeScreen';

export default adaptive(Mobile, Desktop);
