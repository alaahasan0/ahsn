import { adaptive } from '@/desktop/layout';
import { ClientsDesktop } from '@/desktop/screens/staff/DirectoryDesktop';
import Mobile from '@/features/clients/ClientsScreen';

export default adaptive(Mobile, ClientsDesktop);
