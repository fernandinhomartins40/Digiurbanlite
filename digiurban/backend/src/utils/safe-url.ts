/** Endereço para o registro: consulta sem valores e nada que pareça documento, telefone, e-mail ou nome no caminho. */
export function safeUrl(url: string | undefined): string {
  const [path, query] = String(url || '').split('?', 2);
  const clean = path.split('/').map(safeSegment).join('/');
  if (!query) return clean;
  const names = [...new Set(query.split('&').map((part) => part.split('=')[0]).filter((name) => /^[A-Za-z0-9_.[\]-]{1,40}$/.test(name)))];
  return names.length ? `${clean}?${names.map((name) => `${name}=*`).join('&')}` : clean;
}

function safeSegment(segment: string): string {
  let text = segment;
  try {
    text = decodeURIComponent(segment);
  } catch {
    return '*';
  }
  // rota, id do sistema e arquivo passam; espaço, acento, @ e número longo não
  if (!/^[A-Za-z0-9._~:-]*$/.test(text)) return '*';
  const digits = text.replace(/[.-]/g, '');
  return /^\d{7,}$/.test(digits) || /^[\d.-]{8,}$/.test(text) ? '*' : text;
}
