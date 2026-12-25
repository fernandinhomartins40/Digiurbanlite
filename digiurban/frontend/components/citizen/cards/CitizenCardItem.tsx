'use client';

/** Uma ficha na tela Meus dados: o que tem, de onde veio, quando foi conferida e onde foi usada. */

import { useState } from 'react';
import { Check, Loader2, Pencil, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { senseClass } from '@/lib/senses';
import { cardLines, formatCardDate } from './card-kinds';
import type { CitizenCardWithUses } from './useCitizenCards';

interface CitizenCardItemProps {
  card: CitizenCardWithUses;
  onEdit: () => void;
  onConfirm: () => Promise<unknown>;
  onDelete: () => Promise<unknown>;
}

const ORIGIN: Record<CitizenCardWithUses['source'], string> = {
  CITIZEN: 'Você informou',
  DOCUMENT: 'Veio da foto de um documento',
  STAFF: 'Guardada no atendimento da prefeitura',
};

export function CitizenCardItem({ card, onEdit, onConfirm, onDelete }: CitizenCardItemProps) {
  const [busy, setBusy] = useState<'confirm' | 'delete' | null>(null);

  const run = async (action: 'confirm' | 'delete', work: () => Promise<unknown>) => {
    setBusy(action);
    try {
      await work();
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="space-y-3 rounded-2xl border bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words font-semibold text-gray-900">{card.label}</h3>
        {card.data && card.needsConfirmation && <span className={senseClass('waiting')}>Ainda está certo?</span>}
      </div>

      {card.data ? (
        <>
          <dl className="space-y-1.5 text-sm">
            {cardLines(card.kind, card.data).map((line) => (
              <div key={line.label} className="flex flex-col sm:flex-row sm:gap-4">
                <dt className="text-gray-500 sm:w-44 sm:shrink-0">{line.label}</dt>
                <dd className="min-w-0 break-words text-gray-900">{line.value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-gray-500">
            {ORIGIN[card.source] || ORIGIN.CITIZEN} · Conferida em {formatCardDate(card.confirmedAt)}
          </p>
        </>
      ) : (
        <p className="text-sm text-gray-600">
          Não conseguimos abrir esta ficha. Seus pedidos não foram afetados. Você pode apagar e guardar de novo.
        </p>
      )}

      {card.uses.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer rounded py-1 text-gray-700">
            Usada em {card.uses.length} {card.uses.length === 1 ? 'pedido' : 'pedidos'}
          </summary>
          <ul className="mt-1 space-y-1.5 border-l pl-3">
            {card.uses.map((use, index) => (
              <li key={index} className="break-words text-gray-600">
                <span className="text-gray-900">{use.serviceName || 'Pedido'}</span>
                {use.protocolNumber && ` · nº ${use.protocolNumber}`} · {formatCardDate(use.usedAt)}
                {use.channel === 'BALCAO' && ' · no balcão'}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-xs text-gray-500">Ainda não foi usada em nenhum pedido.</p>
      )}

      <div className="flex flex-wrap gap-2">
        {card.data && card.needsConfirmation && (
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run('confirm', onConfirm)} aria-label={`Está certo: ${card.label}`}>
            {busy === 'confirm' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
            Está certo
          </Button>
        )}
        {card.data && (
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={onEdit} aria-label={`Corrigir ${card.label}`}>
            <Pencil className="mr-1.5 h-3.5 w-3.5" />
            Corrigir
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          className="text-red-600 hover:bg-red-50 hover:text-red-700"
          disabled={busy !== null}
          onClick={() => run('delete', onDelete)}
          aria-label={`Apagar ${card.label}`}
        >
          {busy === 'delete' ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Trash2 className="mr-1.5 h-4 w-4" />}
          Apagar
        </Button>
      </div>
    </li>
  );
}
