import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/CreateHoldDesktop';
import Mobile from '@/features/availability/CreateHoldScreen';

export default adaptive(Mobile, Desktop);
