/**
 * Apaga os arquivos de registro do servidor fora do prazo (ao subir e todo dia, 03:50).
 * O winston só apaga os arquivos que ELE anotou, e só quando troca de arquivo: os de
 * versões antigas e os de erro raro (exceptions-*) ficariam para sempre no volume.
 */
import fs from 'fs';
import path from 'path';
import cron from 'node-cron';

export const LOG_KEEP_DAYS = 7;
/** Um por visita: volumosos */
const HTTP_KEEP_DAYS = 3;
const DAY = 86_400_000;

/** Só arquivos de registro, direto na pasta; atalho e subpasta não são tocados. */
export function removeOldLogs(dir: string, now = Date.now()): { removed: number; failed: number } {
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return { removed: 0, failed: 0 }; // pasta não existe: nada guardado
  }
  let removed = 0;
  let failed = 0;
  for (const name of names) {
    if (!/\.log(?:\.\d+)?(?:\.gz)?$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      const info = fs.lstatSync(file);
      if (!info.isFile()) continue;
      const keep = (name.startsWith('http-') ? HTTP_KEEP_DAYS : LOG_KEEP_DAYS) * DAY;
      if (now - info.mtimeMs <= keep) continue;
      fs.unlinkSync(file);
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  return { removed, failed };
}

export function initLogCleanupJob() {
  const run = () => {
    const { removed, failed } = removeOldLogs(process.env.LOGS_DIR || path.join(process.cwd(), 'logs'));
    if (removed || failed) console.log(`[JOB] Registros antigos: ${removed} apagado(s)${failed ? `, ${failed} não puderam ser apagados` : ''}`);
  };
  run();
  cron.schedule('50 3 * * *', run, { timezone: 'America/Sao_Paulo' });
}
