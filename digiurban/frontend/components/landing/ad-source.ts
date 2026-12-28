/**
 * De qual anúncio a pessoa veio: o link traz fbclid (Meta) e utm_campaign. Fica neste navegador por
 * 28 dias e só segue junto com o pedido de demonstração. Sem cookie e sem script da Meta no site.
 */
const KEY = 'digiurban-origem-anuncio';
const TTL_MS = 28 * 86_400_000;

export interface AdSource {
  fbc?: string;
  campaign?: string;
}

export function readAdSource(now = Date.now()): AdSource {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as (AdSource & { at?: number }) | null;
    if (!saved?.at || now - saved.at > TTL_MS) return {};
    return { fbc: saved.fbc, campaign: saved.campaign };
  } catch {
    return {};
  }
}

export function saveAdSource(search: string, now = Date.now()): void {
  const query = new URLSearchParams(search);
  const fbclid = query.get('fbclid');
  const campaign = query.get('utm_campaign');
  if (!fbclid && !campaign) return;
  const old = readAdSource(now);
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        fbc: fbclid ? `fb.1.${now}.${fbclid}`.slice(0, 300) : old.fbc,
        campaign: campaign ? campaign.slice(0, 60) : old.campaign,
        at: now,
      }),
    );
  } catch {
    // Armazenamento bloqueado: o pedido segue igual, sem o anúncio
  }
}
