/**
 * Cifra dos cadastros antigos (RG, nome da mãe, renda), a cada 5 minutos, em
 * lotes. Só age com as duas opções ligadas em Super-admin › Privacidade
 * (desligadas por padrão). Passo a passo: docs/CIFRA-DADOS-CIDADAO.md.
 */

import cron from 'node-cron';
import { runFieldCipherConversion, warmFieldCipherKey } from '../services/citizen-field-crypto/convert.service';

export function initCitizenFieldCryptoJob() {
  warmFieldCipherKey().catch((error: any) => console.error('[cifra] a chave não pôde ser conferida ao subir:', error?.message || error));
  cron.schedule('*/5 * * * *', async () => {
    try {
      const run = await runFieldCipherConversion();
      if (run) console.log(`[JOB] Cifra dos cadastros: ${run.changed} convertido(s)${run.finished ? '' : ', continua na próxima rodada'}`);
    } catch (error: any) {
      console.error('[JOB] ❌ Erro na cifra dos cadastros:', error?.message || error);
    }
  });
  console.log('✅ Job da cifra dos cadastros iniciado (a cada 5 minutos, se ligado no painel)');
}
