'use client';

/**
 * "Quer guardar para o próximo pedido?" — aparece DEPOIS do envio (portal e balcão).
 * Não chama API: tudo vem por propriedades. Sem rascunho, não mostra nada.
 *
 *   drafts     o que dá para guardar deste pedido ({ kind, label, data }), um por tipo
 *   onSave     (draft) grava UMA ficha; `draft.label` vem com o nome escolhido.
 *              Se falhar, lance Error com a frase para a pessoa
 *   audience   'citizen' (padrão) ou 'staff' (balcão: o servidor pergunta à pessoa)
 *
 * A caixa vem sempre DESMARCADA e nada é gravado sem marcar e tocar em "Guardar".
 * Em denúncia anônima, não use este componente.
 */

import { useId, useState } from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { CARD_KIND_INFO, cardSummary, type CardDraft, type CardKind } from './card-kinds';

interface SaveCardPromptProps {
  drafts: CardDraft[];
  onSave: (draft: CardDraft) => Promise<unknown>;
  audience?: 'citizen' | 'staff';
  className?: string;
}

type ByKind<T> = Partial<Record<CardKind, T>>;

export function SaveCardPrompt({ drafts, onSave, audience = 'citizen', className }: SaveCardPromptProps) {
  const baseId = useId();
  const [checked, setChecked] = useState<ByKind<boolean>>({});
  const [labels, setLabels] = useState<ByKind<string>>({});
  const [saved, setSaved] = useState<ByKind<boolean>>({});
  const [errors, setErrors] = useState<ByKind<string>>({});
  const [saving, setSaving] = useState(false);
  const staff = audience === 'staff';
  if (!drafts.length) return null;

  const toSave = drafts.filter((draft) => checked[draft.kind] && !saved[draft.kind]);

  const save = async () => {
    setSaving(true);
    setErrors({});
    // uma de cada vez: se uma falhar, as outras continuam guardadas
    for (const draft of toSave) {
      try {
        await onSave({ ...draft, label: (labels[draft.kind] ?? draft.label).trim() || draft.label });
        setSaved((state) => ({ ...state, [draft.kind]: true }));
      } catch (error) {
        // TypeError = sem conexão: o texto do navegador vem em inglês
        const message = error instanceof Error && !(error instanceof TypeError) ? error.message : '';
        setErrors((state) => ({ ...state, [draft.kind]: message || 'Não foi possível guardar agora. O pedido já foi enviado.' }));
      }
    }
    setSaving(false);
  };

  return (
    <section className={cn('space-y-3 rounded-2xl border bg-white p-4 text-left', className)} aria-labelledby={`${baseId}-title`}>
      <div>
        <h2 id={`${baseId}-title`} className="text-base font-semibold text-gray-900">
          {staff ? 'A pessoa quer guardar para o próximo pedido?' : 'Quer guardar para o próximo pedido?'}
        </h2>
        <p className="text-sm text-gray-600">
          {staff
            ? 'Só marque se ela concordar. Ela vê, corrige e apaga em Meus dados, no portal.'
            : 'Assim você não precisa digitar de novo. Fica guardado com proteção, e você apaga quando quiser em Meus dados.'}
        </p>
      </div>

      {drafts.map((draft) => {
        const { kind } = draft;
        const id = `${baseId}-${kind}`;
        if (saved[kind]) {
          return (
            <p key={kind} role="status" className="flex items-start gap-2 text-sm text-gray-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-600" aria-hidden="true" />
              Dados {CARD_KIND_INFO[kind].ofThis} guardados em Meus dados.
            </p>
          );
        }
        return (
          <div key={kind} className="space-y-3 rounded-xl border p-3">
            <label htmlFor={id} className="flex cursor-pointer items-start gap-3">
              <Checkbox
                id={id}
                className="mt-0.5"
                checked={checked[kind] === true}
                onCheckedChange={(value) => setChecked((state) => ({ ...state, [kind]: value === true }))}
                disabled={saving}
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-gray-900">Guardar os dados {CARD_KIND_INFO[kind].ofThis}</span>
                <span className="block break-words text-sm text-gray-600">{cardSummary(kind, draft.data)}</span>
              </span>
            </label>
            {checked[kind] && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-label`}>Nome para reconhecer</Label>
                <Input
                  id={`${id}-label`}
                  value={labels[kind] ?? draft.label}
                  onChange={(event) => setLabels((state) => ({ ...state, [kind]: event.target.value }))}
                  maxLength={60}
                  autoComplete="off"
                  disabled={saving}
                  aria-describedby={`${id}-hint`}
                />
                <p id={`${id}-hint`} className="text-xs text-gray-500">
                  Exemplo: {CARD_KIND_INFO[kind].labelExample}. Não escreva placa nem número de documento.
                </p>
              </div>
            )}
            {errors[kind] && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{errors[kind]}</p>}
          </div>
        );
      })}

      {toSave.length > 0 && (
        <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={save} disabled={saving}>
          {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
          Guardar
        </Button>
      )}
    </section>
  );
}
