import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/InboxDesktop';
import Mobile from '@/features/communications/InboxScreen';

export default adaptive(Mobile, Desktop);
