import { adaptive } from '@/desktop/layout';
import { DocumentsDesktop } from '@/desktop/screens/staff/DirectoryDesktop';
import Mobile from '@/features/documents/DocumentsScreen';

export default adaptive(Mobile, DocumentsDesktop);
