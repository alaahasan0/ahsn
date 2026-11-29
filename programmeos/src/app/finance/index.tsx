import { adaptive } from '@/desktop/layout';
import { FinanceDesktop } from '@/desktop/screens/staff/FinanceDesktop';
import Mobile from '@/features/finance/FinanceScreen';

export default adaptive(Mobile, FinanceDesktop);
