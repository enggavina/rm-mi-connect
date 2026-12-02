import { isNativeWorkshopMediaPath } from '../web/workshop-media';
import { receivingPhotoToken } from './receiving-template';

const headers = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

export async function openReceivingPhoto(token: string, options: {
  storageOrigin: string;
  lookup: (token: string) => Promise<string | null>;
  sign: (path: string) => Promise<string | undefined>;
}): Promise<Response> {
  const unavailable = () => new Response('Foto indisponível ou link vencido.', { status: 404, headers });
  if (!receivingPhotoToken.safeParse(token).success) return unavailable();
  try {
    const path = await options.lookup(token);
    if (!path || !isNativeWorkshopMediaPath(path) || !/\.(jpg|png)$/.test(path)) return unavailable();
    const signed = await options.sign(path);
    if (!signed) return unavailable();
    const url = new URL(signed);
    if (url.origin !== options.storageOrigin || url.username || url.password || url.hash
      || url.pathname !== `/storage/v1/object/sign/rm-documentos/${path}` || !url.searchParams.get('token')) return unavailable();
    return new Response(null, { status: 302, headers: { ...headers, Location: url.href } });
  } catch {
    return new Response('Não foi possível abrir a foto agora.', { status: 503, headers });
  }
}
