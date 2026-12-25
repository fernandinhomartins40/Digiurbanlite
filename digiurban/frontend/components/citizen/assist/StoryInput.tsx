'use client';

import { useId } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

interface StoryInputProps {
  title: string;
  hint: string;
  placeholder: string;
  action: string;
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  busy: boolean;
  message?: string | null;
  /** contorno quando já há outro botão de destaque na tela */
  variant?: 'default' | 'outline';
}

/** Caixa de relato. O ditado é o do teclado do aparelho: nenhum áudio passa por aqui. */
export function StoryInput({ title, hint, placeholder, action, value, onChange, onSend, busy, message, variant = 'default' }: StoryInputProps) {
  const id = useId();
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={id} className="block text-base font-semibold text-gray-900">{title}</label>
        <p id={`${id}-hint`} className="text-sm text-gray-600">{hint}</p>
      </div>
      <Textarea
        id={id}
        aria-describedby={`${id}-hint`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={3}
        maxLength={1000}
        autoComplete="off"
        className="resize-none text-base"
      />
      <Button type="button" variant={variant} onClick={onSend} disabled={busy || value.trim().length < 3} className="h-11 w-full sm:w-auto">
        {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}
        {busy ? 'Um momento...' : action}
      </Button>
      <p role="status" className="text-sm text-gray-700 empty:hidden">{message}</p>
    </div>
  );
}
