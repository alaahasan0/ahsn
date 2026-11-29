import { adaptive } from '@/desktop/layout';
import { LogisticsDesktop } from '@/desktop/screens/staff/ModulesDesktop';
import Mobile from '@/features/logistics/LogisticsHubScreen';

export default adaptive(Mobile, LogisticsDesktop);
