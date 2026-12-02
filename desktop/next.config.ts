import type { NextConfig } from 'next';
import path from 'node:path';
const config: NextConfig = {
  output: 'standalone', poweredByHeader: false, outputFileTracingRoot: path.resolve(process.cwd()),
  // Keep CI/Railway builds within a modest memory budget, including on large-core hosts.
  experimental: { cpus: 2 },
  async headers() {
    return [{ source: '/:path*', headers: [
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    ] }, { source: '/api/reports/mcp', headers: [
      { key: 'Referrer-Policy', value: 'same-origin' },
    ] }, { source: '/api/recebimentos/fotos/:token', headers: [
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ] }, { source: '/api/recebimentos/nota-fiscal/:token', headers: [
      { key: 'Referrer-Policy', value: 'no-referrer' },
    ] }, { source: '/operacao/celulas/:cellId', headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    ] }, { source: '/operacao/celulas/:cellId/projetos/:projectId/registro-fotos', headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    ] }, { source: '/operacao/recebimento', headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    ] }, { source: '/operacao/celulas/:cellId/projetos/:projectId/formularios/:formId', headers: [
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    ] }, { source: '/operacao/celulas/:cellId/projetos/:projectId/formularios/registros/:recordId',
      has: [{ type: 'query', key: 'modo', value: 'corrigir' }], headers: [
        { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=()' },
    ] }];
  },
};
export default config;
