import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/WorkloadDesktop';
import Mobile from '@/features/availability/WorkloadScreen';

export default adaptive(Mobile, Desktop);
