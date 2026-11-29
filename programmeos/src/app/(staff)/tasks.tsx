import { adaptive } from '@/desktop/layout';
import Desktop from '@/desktop/screens/staff/TasksDesktop';
import Mobile from '@/features/tasks/TasksScreen';

export default adaptive(Mobile, Desktop);
