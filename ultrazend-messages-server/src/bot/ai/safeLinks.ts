/**
 * Texto escrito pela IA: só pode virar link o endereço do próprio site ou de
 * *.gov.br. O resto aparece como texto. Mensagem escrita pela prefeitura
 * (boas-vindas, perguntas frequentes) não passa por aqui.
 *
 * O chat desenha markdown e transforma endereço solto em link sozinho; por isso
 * o endereço de fora vai como código (`...`), que nunca vira link.
 */

function ownHosts(): string[] {
  const hosts: string[] = [];
  for (const value of [process.env.FRONTEND_URL, process.env.BASE_URL, process.env.TENANT_BASE_DOMAIN]) {
    if (!value) continue;
    try {
      hosts.push(new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.replace(/^www\./, ''));
    } catch {
      // configuração inválida não libera nada
    }
  }
  return hosts;
}

export function isAllowedLink(address: string): boolean {
  try {
    const url = new URL(/^www\./i.test(address) ? `https://${address}` : address);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^[a-z0-9.-]+$/.test(url.hostname)) return false;
    const host = url.hostname.replace(/^www\./, '');
    return host === 'gov.br' || host.endsWith('.gov.br') || ownHosts().includes(host);
  } catch {
    return false;
  }
}

const ADDRESS = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|(?:mailto|xmpp):)[^\s]+|[^\s@()]+@[^\s@()]+\.[a-z]{2,}/gi;

export function neutralizeLinks(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b-\u001f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[\\<>]/g, '')
    .replace(/`/g, "'")
    .replace(/&(?=#|[a-z0-9]+;)/gi, '')
    // [texto](endereço) → "texto: endereço", para o endereço nunca ficar escondido
    .replace(/!?\[([^\]]*)\]\(\s*([^)\s]+)[^)]*\)/g, (_m, label: string, url: string) => (label.trim() && label.trim() !== url ? `${label.trim()}: ${url}` : url))
    .replace(/[[\]]/g, '')
    .replace(ADDRESS, (token) => {
      const address = token.replace(/[).,;:!?'"*_~]+$/, '');
      return isAllowedLink(address) ? token : `\`${address}\`${token.slice(address.length)}`;
    });
}
