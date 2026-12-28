/**
 * Avisa o painel de campanhas da Fuse Agência quando alguém pede uma DEMONSTRAÇÃO na landing;
 * o painel repassa à Meta (API de Conversões) com e-mail, telefone e id em hash.
 *
 * NUNCA usar com dado de cidadão, servidor, protocolo ou atendimento: só o formulário público de
 * demonstração chama este arquivo (routes/public-leads.routes.ts). A política de privacidade
 * (frontend/app/privacidade, item 13) promete exatamente isso.
 *
 * Sem SALES_PANEL_KEY não faz nada. Falha vai só para o log e nunca atrapalha o pedido.
 */
const PANEL_URL = 'https://painel.fuseagencia.com.br/campanhas/api/vendas/evento';

export interface DemoRequest {
  id: string;
  email: string;
  phone?: string | null;
  fbc?: string;
  campaign?: string;
}

export async function notifyDemoToSalesPanel(
  demo: DemoRequest,
  options: { fetch?: typeof fetch; pauseMs?: number } = {},
): Promise<boolean> {
  const key = process.env.SALES_PANEL_KEY;
  if (!key) return false;
  const send = options.fetch ?? fetch;
  const body = JSON.stringify({
    origem: 'digiurban',
    evento: 'cadastro',
    event_id: `digiurban-demo-${demo.id}`,
    cliente_id: demo.id,
    email: demo.email,
    telefone: demo.phone || undefined,
    url: 'https://digiurban.com.br/landing',
    fbc: demo.fbc,
    campanha: demo.campaign,
  });
  let error = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, (options.pauseMs ?? 5000) * attempt));
    try {
      const res = await send(PANEL_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body,
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) return true;
      error = `HTTP ${res.status}`;
      if (res.status < 500) break; // dado ou chave errada: repetir não ajuda
    } catch (err: any) {
      error = err?.message;
    }
  }
  console.warn('[LEADS] painel de campanhas não recebeu o pedido de demonstração:', error);
  return false;
}
