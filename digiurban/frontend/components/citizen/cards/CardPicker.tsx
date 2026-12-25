'use client';

/**
 * Escolher uma ficha guardada para preencher o pedido (portal e balcão).
 * Não chama API: tudo vem por propriedades. Sem opções, não mostra nada.
 *
 *   options      fichas que servem para o serviço ({ card, suggestions })
 *   selected     ficha escolhida em cada tipo: { IMOVEL: 'id' }; sem valor = nenhuma
 *   onChange     (kind, option | null): null = a pessoa prefere não usar.
 *                Quem usa aplica option.suggestions sem apagar o que já foi digitado
 *   onConfirm    opcional: "Ainda está certo" (mais de 12 meses sem conferir).
 *                Quem usa devolve `options` já com needsConfirmation = false
 *   audience     'citizen' (padrão) ou 'staff' (balcão: fala da pessoa atendida)
 *   disabled     trava enquanto envia
 *
 * Nenhuma ficha vem escolhida, mesmo que só exista uma.
 */

import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { senseClass } from '@/lib/senses';
import { cn } from '@/lib/utils';
import { CARD_KINDS, CARD_KIND_INFO, cardSummary, type CardKind, type CardOption } from './card-kinds';

interface CardPickerProps {
  options: CardOption[];
  selected: Partial<Record<CardKind, string | null>>;
  onChange: (kind: CardKind, option: CardOption | null) => void;
  onConfirm?: (cardId: string) => Promise<unknown>;
  audience?: 'citizen' | 'staff';
  disabled?: boolean;
  className?: string;
}

const NONE = 'none';

export function CardPicker({ options, selected, onChange, onConfirm, audience = 'citizen', disabled, className }: CardPickerProps) {
  const baseId = useId();
  const [confirming, setConfirming] = useState<string | null>(null);
  const staff = audience === 'staff';
  const kinds = CARD_KINDS.filter((kind) => options.some((option) => option.card.kind === kind));
  if (!kinds.length) return null;

  const confirm = async (cardId: string) => {
    if (!onConfirm) return;
    setConfirming(cardId);
    try {
      await onConfirm(cardId);
    } catch {
      toast.error('Não foi possível confirmar agora. Você pode continuar o pedido.');
    } finally {
      setConfirming(null);
    }
  };

  return (
    <section className={cn('space-y-4 rounded-2xl border bg-white p-4', className)} aria-labelledby={`${baseId}-title`}>
      <div>
        <h2 id={`${baseId}-title`} className="text-base font-semibold text-gray-900">
          {staff ? 'Usar dados que a pessoa já guardou?' : 'Usar dados que você já guardou?'}
        </h2>
        <p className="text-sm text-gray-600">
          {staff ? 'Eles preenchem parte do pedido. Confira com a pessoa antes de enviar.' : 'Eles preenchem parte do pedido. Você confere antes de enviar.'}
        </p>
      </div>

      {kinds.map((kind) => {
        const info = CARD_KIND_INFO[kind];
        const Icon = info.icon;
        const items = options.filter((option) => option.card.kind === kind);
        const chosen = items.find((option) => option.card.id === selected[kind]);
        const groupId = `${baseId}-${kind}`;
        return (
          <div key={kind} className="space-y-2">
            <p id={groupId} className="flex items-center gap-2 text-sm font-medium text-gray-900">
              <Icon className="h-4 w-4 text-gray-500" aria-hidden="true" />
              {staff ? info.title.replace('Meu ', '').replace(/^./, (letter) => letter.toUpperCase()) : info.title}
            </p>
            <RadioGroup
              aria-labelledby={groupId}
              value={chosen?.card.id || NONE}
              onValueChange={(value) => onChange(kind, items.find((option) => option.card.id === value) || null)}
              disabled={disabled}
            >
              {items.map(({ card }) => (
                <label
                  key={card.id}
                  htmlFor={`${groupId}-${card.id}`}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-3 hover:bg-gray-50"
                >
                  <RadioGroupItem value={card.id} id={`${groupId}-${card.id}`} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium text-gray-900">{card.label}</span>
                    <span className="block break-words text-sm text-gray-600">{cardSummary(card.kind, card.data)}</span>
                    {card.needsConfirmation && <span className={cn(senseClass('waiting'), 'mt-1')}>Ainda está certo?</span>}
                  </span>
                </label>
              ))}
              <label htmlFor={`${groupId}-${NONE}`} className="flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 hover:bg-gray-50">
                <RadioGroupItem value={NONE} id={`${groupId}-${NONE}`} className="shrink-0" />
                <span className="text-sm text-gray-900">Não usar, vou preencher</span>
              </label>
            </RadioGroup>

            {chosen?.card.needsConfirmation && (
              <div role="status" className="space-y-2 rounded-xl bg-gray-50 p-3 text-sm text-gray-700">
                <p>Faz mais de um ano que estes dados não são conferidos. Se algo mudou, corrija no pedido.</p>
                {onConfirm && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={disabled || confirming !== null}
                    onClick={() => confirm(chosen.card.id)}
                  >
                    {confirming === chosen.card.id && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
                    Ainda está certo
                  </Button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}
