import { adaptive } from '@/desktop/layout';
import { LearnerDashboardDesktop } from '@/desktop/screens/persona/PersonaDesktop';
import Mobile from '@/features/learner-mode/LearnerHomeScreen';

export default adaptive(Mobile, LearnerDashboardDesktop);
