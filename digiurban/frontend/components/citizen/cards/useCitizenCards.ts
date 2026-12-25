'use client';

/**
 * Fichas "Meus dados" pela rota do CIDADÃO. Só para o portal: o balcão usa a
 * rota do servidor e passa os dados aos mesmos componentes por propriedades.
 *
 *   useCitizenCards()             tela Meus dados: listar, guardar, corrigir, confirmar, apagar
 *   useServiceCards(serviceId)    pedido: opções do CardPicker e rascunhos do SaveCardPrompt
 *
 * Nada do conteúdo vai para o console nem para o armazenamento do navegador.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import type { CardData, CardDraft, CardKind, CardOption, CardUse, CitizenCard } from './card-kinds';

const BASE = '/citizen/data-cards';

export type CitizenCardWithUses = CitizenCard & { uses: CardUse[] };

/** apiRequest muda a cada atualização do contexto; aqui a função fica estável */
function useCardApi() {
  const { apiRequest } = useCitizenAuth();
  const ref = useRef(apiRequest);
  ref.current = apiRequest;
  return useCallback(
    (path: string, method = 'GET', body?: unknown) =>
      ref.current(`${BASE}${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
    []
  );
}

const idPath = (id: string) => `/${encodeURIComponent(id)}`;

export function useCitizenCards() {
  const api = useCardApi();
  const [cards, setCards] = useState<CitizenCardWithUses[]>([]);
  const [maxPerKind, setMaxPerKind] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api('');
      setCards(response.cards || []);
      if (response.maxPerKind) setMaxPerKind(response.maxPerKind);
    } catch (failure: any) {
      // sem "status" é falha de conexão: o texto do navegador vem em inglês
      setError(failure?.status ? failure.message : 'Não foi possível abrir os seus dados. Confira a internet e tente de novo.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const replace = (card: CitizenCard) => setCards((list) => list.map((item) => (item.id === card.id ? { ...item, ...card } : item)));

  return {
    cards,
    maxPerKind,
    loading,
    error,
    reload,
    create: async (input: { kind: CardKind; label: string; data: CardData }) => {
      const { card } = await api('', 'POST', input);
      setCards((list) => [...list, { ...card, uses: [] }]);
    },
    update: async (id: string, input: { label?: string; data?: CardData }) => replace((await api(idPath(id), 'PUT', input)).card),
    confirm: async (id: string) => replace((await api(`${idPath(id)}/confirm`, 'POST')).card),
    remove: async (id: string) => {
      try {
        await api(idPath(id), 'DELETE');
      } catch (failure: any) {
        if (failure?.status !== 404) throw failure; // já apagada em outro aparelho
      }
      setCards((list) => list.filter((item) => item.id !== id));
    },
  };
}

/**
 * Fichas dentro de um pedido. `serviceId` vazio = não consulta nada (use assim
 * em denúncia anônima ou pedido manual). Falha aqui nunca impede o pedido:
 * `options` fica vazio e `findDrafts` devolve lista vazia.
 */
export function useServiceCards(serviceId?: string | null) {
  const api = useCardApi();
  const [options, setOptions] = useState<CardOption[]>([]);
  const [loading, setLoading] = useState(Boolean(serviceId));

  useEffect(() => {
    setOptions([]);
    setLoading(Boolean(serviceId));
    if (!serviceId) return;
    let current = true;
    api(`/for-service/${encodeURIComponent(serviceId)}`)
      .then((response) => current && setOptions(response.options || []))
      .catch(() => undefined)
      .finally(() => current && setLoading(false));
    return () => {
      current = false;
    };
  }, [api, serviceId]);

  const actions = useMemo(
    () => ({
      /** "Ainda está certo": passe em CardPicker.onConfirm */
      confirmCard: async (cardId: string) => {
        const { card } = await api(`${idPath(cardId)}/confirm`, 'POST');
        setOptions((list) =>
          list.map((option) =>
            option.card.id === cardId
              ? { card, suggestions: option.suggestions.map((item) => ({ ...item, confidence: 'HIGH' as const })) }
              : option
          )
        );
      },
      /** Depois de enviar o pedido: o que dá para guardar */
      findDrafts: async (formData: Record<string, unknown>): Promise<CardDraft[]> => {
        if (!serviceId) return [];
        try {
          return (await api('/drafts', 'POST', { serviceId, formData })).drafts || [];
        } catch {
          return [];
        }
      },
      /** Passe em SaveCardPrompt.onSave */
      saveDraft: async (draft: CardDraft) => {
        await api('', 'POST', { ...draft, serviceId: serviceId || undefined });
      },
      /** Depois de enviar o pedido, para cada ficha usada */
      registerUse: async (cardId: string, protocolId: string) => {
        try {
          await api(`${idPath(cardId)}/used`, 'POST', { protocolId });
        } catch {
          // só o histórico da ficha: o pedido já foi enviado
        }
      },
    }),
    [api, serviceId]
  );

  return { options, loading, ...actions };
}
