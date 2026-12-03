import { stagingLogin, stagingLogout } from '@/lib/crm/staging';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const POST = stagingLogin;
export const DELETE = stagingLogout;
