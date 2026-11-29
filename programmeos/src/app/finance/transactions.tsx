import { adaptive } from '@/desktop/layout';
import { TransactionsDesktop } from '@/desktop/screens/staff/FinanceDesktop';
import Mobile from '@/features/finance/TransactionsScreen';

export default adaptive(Mobile, TransactionsDesktop);
