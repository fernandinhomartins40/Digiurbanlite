'use client';

/**
 * Perguntas do serviço com ajuda: primeiro o que falta, depois "Conferir dados" (o
 * que já veio preenchido, com a origem) e, fechadas, as perguntas opcionais.
 *
 * Um campo não troca de lugar enquanto a pessoa digita: o grupo depende de ter
 * recebido sugestão, e não do que está escrito nele.
 */

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { ServiceFormField } from '@/components/forms/ServiceFormField';
import { fieldProblem, isFilled, sameValue, showValue } from './field-values';
import { AssistField, isOwnField, ORIGIN_TEXT } from './types';
import { Assist, distinctOffers, Offer } from './useAssist';

interface AssistedQuestionsProps {
  fields: AssistField[];
  formData: Record<string, any>;
  assist: Assist;
}

const OTHER = 'other';

/** Dois valores diferentes para a mesma pergunta */
function ConflictChoice({ field, value, offers, onChoose }: { field: AssistField; value: any; offers: Offer[]; onChoose: (value: any) => void }) {
  const id = useId();
  const [other, setOther] = useState(false);
  const chosen = other ? OTHER : offers.findIndex((offer) => isFilled(value) && sameValue(offer.value, value)).toString();
  return (
    <div data-ask={field.id} className="space-y-2 rounded-xl border p-3">
      <p id={id} className="text-sm font-medium text-gray-900">
        {field.label} {field.required && <span className="text-red-500">*</span>}
      </p>
      <p className="text-sm text-gray-600">Encontramos respostas diferentes. Qual está certa?</p>
      <RadioGroup
        aria-labelledby={id}
        value={chosen}
        onValueChange={(next) => {
          setOther(next === OTHER);
          onChoose(next === OTHER ? '' : offers[Number(next)].value);
        }}
      >
        {offers.map((offer, index) => (
          <label key={index} htmlFor={`${id}-${index}`} className="flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 hover:bg-gray-50">
            <RadioGroupItem value={String(index)} id={`${id}-${index}`} className="mt-0.5 shrink-0" />
            <span className="min-w-0">
              <span className="block break-words text-sm font-medium text-gray-900">{showValue(field, offer.value)}</span>
              <span className="block text-xs text-gray-600">Veio {ORIGIN_TEXT[offer.origin]}</span>
            </span>
          </label>
        ))}
        <label htmlFor={`${id}-${OTHER}`} className="flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 hover:bg-gray-50">
          <RadioGroupItem value={OTHER} id={`${id}-${OTHER}`} className="shrink-0" />
          <span className="text-sm text-gray-900">Nenhuma, vou preencher</span>
        </label>
      </RadioGroup>
      {other && <ServiceFormField field={field} value={value} onChange={onChoose} />}
    </div>
  );
}

export function AssistedQuestions({ fields, formData, assist }: AssistedQuestionsProps) {
  const [editing, setEditing] = useState<Record<string, boolean>>({});
  const { offers, offered, answer } = assist;
  const own = fields.filter(isOwnField);
  const optionsOf = (field: AssistField) => distinctOffers(offers[field.id]);

  const ready = own.filter((field) => offered.has(field.id) && optionsOf(field).length === 1);
  const open = own.filter((field) => !ready.includes(field));
  const missing = open.filter((field) => field.required || offered.has(field.id));
  const optional = open.filter((field) => !missing.includes(field));

  const question = (field: AssistField) => {
    const options = optionsOf(field);
    const value = formData[field.id];
    if (offered.has(field.id) && options.length > 1) {
      return <ConflictChoice key={field.id} field={field} value={value} offers={options} onChoose={(next) => answer(field.id, next)} />;
    }
    // a pessoa já tinha escrito: o que chegou depois fica só como oferta
    const late = options.filter((offer) => !sameValue(offer.value, value));
    return (
      <div key={field.id} className="space-y-2">
        <ServiceFormField
          field={field}
          value={value}
          onChange={(next) => {
            // aberta para corrigir, a pergunta não fecha no meio da digitação
            if (offered.has(field.id)) setEditing((state) => ({ ...state, [field.id]: true }));
            answer(field.id, next);
          }}
        />
        {late.map((offer, index) => (
          <p key={index} className="flex flex-wrap items-center gap-x-2 text-sm text-gray-600">
            <span className="min-w-0 break-words">Outra resposta, {ORIGIN_TEXT[offer.origin]}: {showValue(field, offer.value)}</span>
            <button type="button" className="font-medium text-blue-600 hover:underline" onClick={() => answer(field.id, offer.value)}>Usar esta</button>
          </p>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {missing.length > 0 && (
        <section className="space-y-4" aria-label="O que falta responder">
          <h3 className="font-medium text-gray-900">{ready.length ? 'Falta responder' : 'Sobre o pedido'}</h3>
          {missing.map(question)}
        </section>
      )}

      {ready.length > 0 && (
        <section className="space-y-2" aria-label="Conferir dados">
          <div>
            <h3 className="font-medium text-gray-900">Conferir dados</h3>
            <p className="text-sm text-gray-600">Já preenchemos estes para você. Corrija o que não estiver certo.</p>
          </div>
          <ul className="divide-y rounded-xl border">
            {ready.map((field) => {
              const value = formData[field.id];
              const [offer] = optionsOf(field);
              const same = sameValue(offer.value, value);
              if (editing[field.id] || fieldProblem(field, value)) {
                return <li key={field.id} className="px-4 py-3">{question(field)}</li>;
              }
              return (
                <li key={field.id} className="flex items-start gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-gray-600">{field.label}</p>
                    <p className="whitespace-pre-line break-words font-medium text-gray-900">{isFilled(value) ? showValue(field, value) : 'Sem resposta'}</p>
                    <p className="text-xs text-gray-600">
                      {same ? `Veio ${ORIGIN_TEXT[offer.origin]}.` : 'Você corrigiu.'}
                      {same && offer.confidence === 'LOW' && ' Confira se está certo.'}
                    </p>
                  </div>
                  <Button type="button" variant="ghost" size="sm" className="shrink-0" aria-label={`Mudar ${field.label}`} onClick={() => setEditing((state) => ({ ...state, [field.id]: true }))}>
                    Mudar
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {optional.length > 0 && (
        <details className="rounded-xl border">
          <summary className="cursor-pointer px-4 py-3 text-sm">
            <span className="font-medium text-gray-900">Quer contar mais? (opcional)</span>
            <span className="mt-0.5 block text-gray-600">{optional.map((field) => field.label.replace(/\?$/, '')).join(', ')}</span>
          </summary>
          <div className="space-y-4 border-t px-4 py-4">{optional.map(question)}</div>
        </details>
      )}
    </div>
  );
}
