import { hostedOAuthMetadata } from '@/server/reports/hosted-mcp-auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function GET() { return hostedOAuthMetadata('resource'); }
