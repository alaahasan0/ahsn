import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/availability/BookingDetailDesktop';
import Mobile from '@/features/availability/BookingDetailScreen';

export default adaptive(Mobile, Desktop);
