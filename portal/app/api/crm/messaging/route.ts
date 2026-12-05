import {crmContext} from '@/lib/crm/context';
import {messagingHandlers} from '@/lib/crm/messaging';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const {GET,POST}=messagingHandlers(crmContext);
