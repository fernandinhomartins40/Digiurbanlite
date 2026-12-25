import { getFullApiUrl } from '@/lib/api-config';

interface SentMetric {
  serviceId: string;
  durationMs: number;
  fieldsTotal: number;
  fieldsTyped: number;
  fieldsSuggested: number;
  fieldsCorrected: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Só números, sem nenhuma resposta. Qualquer falha é ignorada: o pedido já foi. */
export function sendRequestMetric(metric: SentMetric): void {
  fetch(getFullApiUrl('/assist-metrics'), {
    method: 'POST',
    credentials: 'include',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'CITIZEN_REQUEST_SENT', ...metric, durationMs: Math.min(DAY_MS, Math.max(0, Math.round(metric.durationMs))) }),
  }).catch(() => undefined);
}
