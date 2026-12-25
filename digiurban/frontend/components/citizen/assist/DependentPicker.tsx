'use client';

/** "Para quem é o pedido?": filho ou dependente já cadastrado na família. Sem ninguém, não mostra nada. */

import { useEffect, useId, useState } from 'react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useCitizenAuth } from '@/contexts/CitizenAuthContext';
import { Dependent, dependentsFrom } from './dependents';

interface DependentPickerProps {
  selected: string | null;
  onChange: (person: Dependent | null) => void;
}

const NONE = 'none';

export function DependentPicker({ selected, onChange }: DependentPickerProps) {
  const id = useId();
  const { apiRequest } = useCitizenAuth();
  const [people, setPeople] = useState<Dependent[]>([]);

  useEffect(() => {
    let current = true;
    apiRequest('/citizen/family')
      .then((response: any) => current && setPeople(dependentsFrom(response?.data?.family?.members)))
      .catch(() => undefined); // sem a família, a pessoa digita
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!people.length) return null;
  return (
    <section className="space-y-3 rounded-2xl border bg-white p-4" aria-labelledby={id}>
      <div>
        <h2 id={id} className="text-base font-semibold text-gray-900">Para quem é o pedido?</h2>
        <p className="text-sm text-gray-600">Escolha alguém da sua família para preencher os dados.</p>
      </div>
      <RadioGroup aria-labelledby={id} value={selected || NONE} onValueChange={(value) => onChange(people.find((person) => person.id === value) || null)}>
        {people.map((person) => (
          <label key={person.id} htmlFor={`${id}-${person.id}`} className="flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 hover:bg-gray-50">
            <RadioGroupItem value={person.id} id={`${id}-${person.id}`} className="shrink-0" />
            <span className="min-w-0 break-words text-sm font-medium text-gray-900">{person.name}</span>
          </label>
        ))}
        <label htmlFor={`${id}-${NONE}`} className="flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 hover:bg-gray-50">
          <RadioGroupItem value={NONE} id={`${id}-${NONE}`} className="shrink-0" />
          <span className="text-sm text-gray-900">Outra pessoa, vou preencher</span>
        </label>
      </RadioGroup>
    </section>
  );
}
