import { createHash } from 'node:crypto';
import { getDeployStore, getStore } from '@netlify/blobs';
import { DEFAULT_LINK_DIGEST } from '../../lib/access-config.mjs';
import { handleRequest } from '../../lib/painel.mjs';

export const config = {
  path: ['/api/acesso', '/api/registros', '/api/registros/:kind/:id', '/api/fotos/:id/:photo'],
};

export default function painel(request, context) {
  const override = process.env.FRONTEIRA_LINK_KEY;
  if (override && !/^[a-f0-9]{48}$/.test(override)) {
    return Response.json({ error: 'A chave de acesso configurada no Netlify é inválida.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
  const digest = override ? createHash('sha256').update(override).digest('hex') : DEFAULT_LINK_DIGEST;
  return handleRequest(request, () => {
    const options = { name: 'fronteira-cell-v1', consistency: 'strong' };
    const deployContext = context.deploy?.context;
    return deployContext && deployContext !== 'production' ? getDeployStore(options) : getStore(options);
  }, digest);
}
