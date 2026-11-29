import { adaptive } from '@/desktop/layout';
import { ProgrammeOverviewDesktop } from '@/desktop/screens/programme/ProgrammeWorkspace';
import Mobile from '@/features/programmes/ProgrammeOverviewScreen';

export default adaptive(Mobile, ProgrammeOverviewDesktop);
