'use client';

import { useMemo, useRef } from 'react';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import type { CardSuggestion } from '@/components/citizen/cards/card-kinds';
import type { UnderstandResponse } from './types';

/** Passou disso, a pessoa segue sem a ajuda */
const UNDERSTAND_LIMIT_MS = 15_000;
const READ_LIMIT_MS = 40_000;

export interface DocumentReading {
  read: boolean;
  suggestions: CardSuggestion[];
  message: string | null;
}

/** Rotas da ajuda, sempre com tempo máximo. Quem usa trata a falha como "sem ajuda". */
export function useAssistApi() {
  const { apiRequest } = useCitizenAuth();
  const ref = useRef(apiRequest);
  ref.current = apiRequest;

  return useMemo(() => {
    const post = async (path: string, body: BodyInit, limitMs: number) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), limitMs);
      try {
        return (await ref.current(`/citizen/assist/${path}`, { method: 'POST', body, signal: controller.signal })).data;
      } finally {
        clearTimeout(timer);
      }
    };
    return {
      understand: (input: { text: string; serviceId?: string; cardIds?: string[]; documentSuggestions?: CardSuggestion[]; filled?: string[] }): Promise<UnderstandResponse> =>
        post('understand', JSON.stringify(input), UNDERSTAND_LIMIT_MS),
      readDocument: (file: File, serviceId: string, document: string): Promise<DocumentReading> => {
        const form = new FormData();
        form.append('serviceId', serviceId);
        form.append('document', document);
        form.append('file', file);
        return post('read-document', form, READ_LIMIT_MS);
      },
    };
  }, []);
}
