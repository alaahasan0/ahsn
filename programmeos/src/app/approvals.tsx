import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/ApprovalsDesktop';
import Mobile from '@/features/approvals/ApprovalsScreen';

export default adaptive(Mobile, Desktop);
