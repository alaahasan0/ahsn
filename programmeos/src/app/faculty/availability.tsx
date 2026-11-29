import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/AvailabilityDashboard';
import Mobile from '@/features/availability/AvailabilityBoardScreen';

export default adaptive(Mobile, Desktop);
