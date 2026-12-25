/** Ao sair (e ao abrir a versão nova): apaga do aparelho as respostas que versões antigas guardavam. */
export async function clearCachedResponses(): Promise<void> {
  try {
    if (typeof caches !== 'undefined') await caches.delete('api-cache')
  } catch {
    // navegador sem armazenamento: nada a apagar
  }
}
