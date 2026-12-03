import { Suspense } from 'react';
import { createHash } from 'node:crypto';
import { PortalNavigation } from '@/components/web/portal-navigation';
import { SessionActivity } from '@/components/web/session-activity';
import { PortalShell } from '@/components/web/shell';
import { requireWebUser } from '@/server/web/auth';
import Loading from './loading';
export const dynamic = 'force-dynamic';
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await requireWebUser('em.portal.read');
  const scope = createHash('sha256').update(`portal-navigation:${session.sso?.sessionHash ?? session.user.id}`).digest('hex');
  return <PortalShell profile={session.profile} capabilities={session.sso?.capabilities}><Suspense fallback={<main id="conteudo" className="workspace"><Loading /></main>}><PortalNavigation scope={scope}>{process.env.EM_IDLE_TIMEOUT === 'true' && session.sso && <SessionActivity scope={scope} />}<main id="conteudo" className="workspace">{children}</main></PortalNavigation></Suspense><footer className="portal-footer"><span>EM <span>·</span> MI Electric Brasil</span><span>Gestão da operação</span></footer></PortalShell>;
}
