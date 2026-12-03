import { fixedOriginPost, SSO_HEADERS } from '../sso/handlers';
import { ssoSessionActivity } from '@/server/web/sso-bridge';
import { corporateSettings } from '@/server/web/sso-policy';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (process.env.EM_IDLE_TIMEOUT !== 'true' || process.env.EM_SSO_ENABLED !== 'true') {
    return Response.json({ enabled: false }, { headers: SSO_HEADERS });
  }
  try {
    const settings = corporateSettings();
    if (!settings || !fixedOriginPost(request, settings.publicOrigin)) return new Response(null, { status: 403, headers: SSO_HEADERS });
    const content = await request.text();
    if (content !== 'status' && content !== 'atividade') return new Response(null, { status: 400, headers: SSO_HEADERS });
    return Response.json(await ssoSessionActivity(content === 'atividade'), { headers: SSO_HEADERS });
  } catch {
    return new Response(null, { status: 503, headers: SSO_HEADERS });
  }
}
