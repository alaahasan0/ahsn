import { adaptive } from '@/desktop/layout';
import { LearnersDesktop } from '@/desktop/screens/staff/DirectoryDesktop';
import Mobile from '@/features/learners/LearnerDirectoryScreen';

export default adaptive(Mobile, LearnersDesktop);
