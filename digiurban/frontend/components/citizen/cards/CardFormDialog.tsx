'use client';

/** Guardar ou corrigir uma ficha. `card` vazio = ficha nova do tipo `kind`. */

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CARD_KIND_INFO, cardDataFromForm, formatCardValue, type CardData, type CardField, type CardKind, type CitizenCard } from './card-kinds';

interface CardFormDialogProps {
  kind: CardKind;
  card?: CitizenCard;
  onClose: () => void;
  /** Só vem o que mudou; lance Error com a frase para a pessoa */
  onSave: (input: { label?: string; data?: CardData }) => Promise<unknown>;
}

function typedValue(field: CardField, value: string): string {
  if (field.type === 'cep') return value.replace(/\D/g, '').slice(0, 8).replace(/^(\d{5})(\d)/, '$1-$2');
  if (field.type === 'cnpj') return formatCardValue(field, value.toUpperCase());
  if (field.type === 'placa') return value.toUpperCase();
  return value;
}

export function CardFormDialog({ kind, card, onClose, onSave }: CardFormDialogProps) {
  const info = CARD_KIND_INFO[kind];
  const [label, setLabel] = useState(card?.label ?? '');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(info.fields.map((field) => [field.key, card?.data?.[field.key] === undefined ? '' : formatCardValue(field, card.data[field.key])]))
  );
  const [error, setError] = useState<{ text: string; fieldKey?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const parsed = cardDataFromForm(kind, values);
    if ('error' in parsed) {
      setError({ text: parsed.error, fieldKey: parsed.fieldKey });
      if (parsed.fieldKey) document.getElementById(`card-${parsed.fieldKey}`)?.focus();
      return;
    }
    const input: { label?: string; data?: CardData } = {};
    if (!card || label.trim() !== card.label) input.label = label.trim();
    if (!card || info.fields.some((field) => parsed.data[field.key] !== card.data?.[field.key])) input.data = parsed.data;
    if (!Object.keys(input).length) return onClose();
    setSaving(true);
    try {
      await onSave(input);
      onClose();
    } catch (failure: any) {
      setError({ text: failure?.status ? failure.message : 'Não foi possível guardar. Confira a internet e tente de novo.' });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{card ? `Corrigir ${card.label}` : info.title}</DialogTitle>
          <DialogDescription>Preencha só o que você souber. Tudo aqui é opcional.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} className="space-y-4" noValidate>
          {info.fields.map((field) => {
            const id = `card-${field.key}`;
            const invalid = error?.fieldKey === field.key;
            return (
              <div key={field.key} className="space-y-1.5">
                <Label htmlFor={id}>{field.label}</Label>
                <Input
                  id={id}
                  value={values[field.key]}
                  onChange={(event) => {
                    const value = typedValue(field, event.target.value);
                    setValues((state) => ({ ...state, [field.key]: value }));
                  }}
                  placeholder={field.placeholder}
                  maxLength={field.maxLength}
                  inputMode={field.type === 'cep' ? 'numeric' : field.type === 'area' ? 'decimal' : undefined}
                  autoCapitalize={field.type === 'placa' || field.type === 'cnpj' ? 'characters' : undefined}
                  autoComplete="off"
                  aria-invalid={invalid || undefined}
                  aria-describedby={[field.hint && `${id}-hint`, invalid && 'card-error'].filter(Boolean).join(' ') || undefined}
                />
                {field.hint && <p id={`${id}-hint`} className="text-xs text-gray-500">{field.hint}</p>}
              </div>
            );
          })}
          <div className="space-y-1.5 border-t pt-4">
            <Label htmlFor="card-label">Nome para reconhecer</Label>
            <Input
              id="card-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder={info.labelExample}
              maxLength={60}
              autoComplete="off"
              aria-describedby="card-label-hint"
            />
            <p id="card-label-hint" className="text-xs text-gray-500">
              Exemplo: {info.labelExample}. Não escreva placa nem número de documento.
            </p>
          </div>
          {error && <p id="card-error" role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error.text}</p>}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
            <Button type="submit" disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
              Guardar
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
