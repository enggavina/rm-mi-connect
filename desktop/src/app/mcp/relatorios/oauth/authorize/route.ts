import { hostedAuthorize } from '@/server/reports/hosted-mcp-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const GET = hostedAuthorize;
export const POST = hostedAuthorize;
