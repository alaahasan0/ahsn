import { adaptive } from '@/desktop/layout';
import { AcademicsDesktop } from '@/desktop/screens/staff/ModulesDesktop';
import Mobile from '@/features/academics/AcademicsScreen';

export default adaptive(Mobile, AcademicsDesktop);
