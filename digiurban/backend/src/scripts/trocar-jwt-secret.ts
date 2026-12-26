/**
 * Troca o JWT_SECRET sem perder o que ele tranca no banco (docs/CIFRA-DADOS-CIDADAO.md).
 * Procedimento de servidor, com o sistema PARADO e uma cópia do banco feita.
 *
 *   JWT_SECRET_ANTIGO=... JWT_SECRET_NOVO=... node /app/backend/dist/scripts/trocar-jwt-secret.js            (só confere)
 *   JWT_SECRET_ANTIGO=... JWT_SECRET_NOVO=... node /app/backend/dist/scripts/trocar-jwt-secret.js --gravar
 *
 * Nada do que ele escreve na tela contém segredo.
 */
import { prisma } from '../lib/prisma';
import { changeJwtSecret } from '../services/citizen-field-crypto/jwt-secret-change';

async function main() {
  const write = process.argv.includes('--gravar');
  const result = await changeJwtSecret(process.env.JWT_SECRET_ANTIGO || '', process.env.JWT_SECRET_NOVO || '', write);
  console.log(`Chaves que mudam de segredo: ${result.relocked}. Já estavam com o novo: ${result.already}.`);
  if (result.unreadable.length) {
    console.error(`Não abrem com nenhum dos dois segredos: ${result.unreadable.join(', ')}. Nada foi gravado.`);
    return 1;
  }
  console.log(result.written ? 'Gravado. Troque agora o JWT_SECRET no servidor e suba o sistema.' : 'Só conferência: nada foi gravado. Repita com --gravar.');
  return 0;
}

main()
  .catch((error) => {
    console.error('Não rodou:', error?.code || error?.message || 'erro');
    return 2;
  })
  .then(async (code) => {
    await prisma.$disconnect().catch(() => undefined);
    process.exit(code);
  });
