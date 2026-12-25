'use client';

/**
 * "O que você precisa?" no alto da lista de serviços. Acha o serviço e leva as
 * sugestões pela memória da página (assist-draft). Se falhar ou demorar, a busca e
 * a lista logo abaixo continuam iguais.
 */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import { saveDraft } from './assist-draft';
import { StoryInput } from './StoryInput';
import type { UnderstandResponse, UnderstoodService } from './types';
import { useAssistApi } from './useAssistApi';

const FAILED = 'Não consegui procurar agora. Escolha o serviço na lista abaixo.';

export function NeedBox() {
  const router = useRouter();
  const { citizen } = useCitizenAuth();
  const api = useAssistApi();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [options, setOptions] = useState<UnderstoodService[]>([]);
  const startedAt = useRef(0);
  const asked = useRef('');
  /** muda a cada nova digitação ou busca: resposta atrasada não leva a pessoa para outra tela */
  const turn = useRef(0);
  useEffect(() => () => {
    turn.current += 1;
  }, []);

  const open = (service: UnderstoodService, complete: boolean) => {
    if (citizen) saveDraft({ citizenId: citizen.id, serviceId: service.id, text: asked.current, startedAt: startedAt.current, service, complete });
    router.push(`/cidadao/servicos/${service.id}/solicitar`);
  };

  const send = async () => {
    const mine = ++turn.current;
    asked.current = text.trim();
    setBusy(true);
    setMessage(null);
    setOptions([]);
    let result: UnderstandResponse | null = null;
    let failure = FAILED;
    try {
      result = await api.understand({ text: asked.current });
    } catch (error: any) {
      if (error?.status === 429 && error.message) failure = error.message;
    }
    if (turn.current !== mine) return;
    setBusy(false);
    const chosen = result?.services.find((service) => service.id === result!.chosenServiceId);
    if (chosen) return open(chosen, true);
    setOptions(result?.services || []);
    setMessage(result ? result.message : failure);
  };

  return (
    <section className="space-y-3 rounded-2xl border bg-white p-4 sm:p-5">
      <StoryInput
        title="O que você precisa?"
        hint="Escreva do seu jeito, ou fale usando o microfone do teclado. Não precisa pôr CPF."
        placeholder="Ex.: quero podar a árvore na frente da minha casa"
        action="Encontrar o serviço"
        value={text}
        onChange={(value) => {
          if (!startedAt.current) startedAt.current = Date.now();
          turn.current += 1;
          setBusy(false);
          setText(value);
        }}
        onSend={send}
        busy={busy}
        message={message}
      />
      {options.length > 0 && (
        <ul className="divide-y rounded-xl border">
          {options.map((service) => (
            <li key={service.id}>
              <button type="button" onClick={() => open(service, false)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-gray-50">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium text-gray-900">{service.name}</span>
                  {service.department && <span className="block text-sm text-gray-600">{service.department.name}</span>}
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-gray-400" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
