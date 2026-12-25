/**
 * Preparo dos pedidos (a cada 2 minutos): cartão "pronto para decidir" dos
 * pedidos abertos de serviços com ajuda ligada. Ver services/readiness.
 */

import cron from 'node-cron';
import { runReadinessSweep } from '../services/readiness/readiness.service';

export function initReadinessJob() {
  cron.schedule('*/2 * * * *', async () => {
    try {
      const { prepared, failed } = await runReadinessSweep();
      if (prepared || failed) console.log(`[JOB] Preparo dos pedidos: ${prepared} preparado(s), ${failed} com falha`);
    } catch (error: any) {
      console.error('[JOB] ❌ Erro no preparo dos pedidos:', error?.name || 'erro');
    }
  });
  console.log('✅ Job de preparo dos pedidos iniciado (a cada 2 minutos)');
}
