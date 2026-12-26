'use client';

/**
 * Sugestões de um pedido: guarda de onde veio cada valor e aplica nos campos.
 *
 * Regra principal: o que a pessoa digitou ou escolheu (`touched`) nunca muda
 * sozinho. Um valor só para o campo entra direto; dois valores diferentes deixam o
 * campo vazio até a pessoa escolher. Com `enabled = false` (serviço manual) só
 * registra o que veio do cadastro, para a medição.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useServiceCards } from '@/components/citizen/cards/useCitizenCards';
import type { CardKind, CardOption } from '@/components/citizen/cards/card-kinds';
import { readDraft } from './assist-draft';
import { Dependent, valuesFromDependent } from './dependents';
import { isFilled, plain, sameValue, toScreen, toServer } from './field-values';
import { AssistField, FieldValue, isOwnField, Origin, UnderstoodService } from './types';
import { useAssistApi } from './useAssistApi';

export interface Offer {
  value: FieldValue;
  origin: Origin;
  confidence: 'HIGH' | 'LOW';
  /** ficha, documento ou dependente de onde veio: some junto com ele */
  source?: string;
}

export interface ReadStatus {
  state: 'reading' | 'done' | 'failed';
  text: string;
}

interface Book {
  offers: Record<string, Offer[]>;
  /** digitado ou escolhido pela pessoa */
  touched: Set<string>;
  /** campos que chegaram a mostrar uma sugestão */
  offered: Set<string>;
}

interface Input {
  serviceId: string;
  citizenId?: string;
  enabled: boolean;
  /** cadastro já aplicado aos campos */
  ready: boolean;
  fields: AssistField[];
  profileFields: string[];
  formData: Record<string, any>;
  updateField: (fieldId: string, value: any) => void;
}

/** "Rua A, 10" e "Rua A, 10, Centro" são o mesmo endereço: um só completa o outro */
function completes(longer: FieldValue, shorter: FieldValue): boolean {
  const start = plain(shorter);
  return /[a-z] .*\d/.test(start) && plain(longer).startsWith(`${start} `);
}

/** Valores diferentes entre si, na ordem em que chegaram; entre iguais, fica o mais completo */
export function distinctOffers(offers: Offer[] = []): Offer[] {
  return offers.reduce<Offer[]>((list, offer) => {
    if (list.some((other) => sameValue(other.value, offer.value) || completes(other.value, offer.value))) return list;
    const at = list.findIndex((other) => completes(offer.value, other.value));
    return at < 0 ? [...list, offer] : list.map((other, index) => (index === at ? offer : other));
  }, []);
}

const NOT_READ = 'Não consegui ler esta foto. Você pode preencher os campos e continuar.';
const READABLE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export function useAssist({ serviceId, citizenId, enabled, ready, fields, profileFields, formData, updateField }: Input) {
  const api = useAssistApi();
  const cards = useServiceCards(enabled ? serviceId : null);
  const [book, setBook] = useState<Book>({ offers: {}, touched: new Set(), offered: new Set() });
  const latest = useRef(book);
  const write = useRef(updateField);
  write.current = updateField;
  const data = useRef(formData);
  data.current = formData;

  const [selectedCards, setSelectedCards] = useState<Partial<Record<CardKind, string | null>>>({});
  const [wantedCards, setWantedCards] = useState<string[]>([]);
  const [dependentId, setDependentId] = useState<string | null>(null);
  const [reads, setReads] = useState<Record<string, ReadStatus>>({});
  const readTurn = useRef<Record<string, number>>({});
  const [story, setStory] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const own = useMemo(() => new Map(fields.filter(isOwnField).map((field) => [field.id, field])), [fields]);

  const save = useCallback((next: Book) => {
    latest.current = next;
    setBook(next);
  }, []);

  /** Troca as sugestões de uma origem e ajusta só os campos em que a pessoa não mexeu */
  const change = useCallback(
    (keep: (offer: Offer) => boolean, added: Array<{ fieldId: string } & Offer> = []): number => {
      const current = latest.current;
      const offers: Record<string, Offer[]> = {};
      const offered = new Set(current.offered);
      const changed = new Set<string>();
      for (const [id, list] of Object.entries(current.offers)) {
        offers[id] = list.filter(keep);
        if (offers[id].length !== list.length) changed.add(id);
      }
      const landed = new Set<string>();
      for (const { fieldId, ...offer } of added) {
        const field = own.get(fieldId);
        if (!field) continue; // campo que este município não mostra
        const value = field.options?.length ? field.options.find((option) => sameValue(option, offer.value)) : toScreen(field, offer.value);
        if (value === undefined || !isFilled(value)) continue;
        offers[fieldId] = [...(offers[fieldId] || []), { ...offer, value }];
        changed.add(fieldId);
        landed.add(fieldId);
      }
      for (const id of changed) {
        const field = own.get(id)!;
        const options = distinctOffers(offers[id]);
        if (current.touched.has(id)) {
          if (!options.length) offered.delete(id);
          continue;
        }
        if (options.length) offered.add(id);
        else offered.delete(id);
        write.current(id, options.length === 1 ? options[0].value : field.type === 'checkbox' ? false : '');
      }
      save({ ...current, offers, offered });
      return landed.size;
    },
    [own, save]
  );

  /** A pessoa digitou ou escolheu */
  const answer = useCallback(
    (fieldId: string, value: any) => {
      const current = latest.current;
      if (!current.touched.has(fieldId)) save({ ...current, touched: new Set(current.touched).add(fieldId) });
      write.current(fieldId, value);
    },
    [save]
  );

  // ---------------------------------------------------------------- relato

  const takeUnderstood = useCallback(
    (service: UnderstoodService) => {
      change(
        (offer) => offer.origin !== 'TEXT' && !(offer.origin === 'PROFILE' && offer.source === 'story'),
        service.fields.flatMap((field) =>
          field.suggestions
            // a ficha entra pela escolha dela (abaixo) e o documento, pela foto
            .filter((item) => item.origin === 'TEXT' || item.origin === 'PROFILE')
            .map((item) => ({ fieldId: field.fieldId, value: item.value, origin: item.origin, confidence: item.confidence, source: 'story' }))
        )
      );
      setWantedCards(service.usedCards.map((card) => card.id));
    },
    [change]
  );

  const tell = useCallback(
    async (text: string, quiet = false) => {
      if (!quiet) setStory({ busy: true, message: null });
      let message: string | null = null;
      try {
        const { offers, touched } = latest.current;
        const result = await api.understand({
          text,
          serviceId,
          filled: [...touched],
          documentSuggestions: Object.entries(offers).flatMap(([fieldId, list]) =>
            list
              .filter((offer) => offer.origin === 'DOCUMENT')
              .map((offer) => ({ fieldId, value: toServer(own.get(fieldId)!, offer.value), origin: 'DOCUMENT' as const, confidence: offer.confidence }))
          ),
        });
        if (!alive.current) return;
        const service = result.services.find((item) => item.id === serviceId);
        if (service?.assisted) takeUnderstood(service);
        message = service?.fields.length ? 'Pronto. Confira o que preenchemos e responda o que falta.' : 'Anotado. Agora responda as perguntas abaixo.';
      } catch {
        message = 'Não consegui preencher agora. Responda as perguntas abaixo normalmente.';
      }
      if (alive.current && !quiet) setStory({ busy: false, message });
    },
    [api, own, serviceId, takeUnderstood]
  );

  // ---------------------------------------------------------------- ficha

  const selectCard = useCallback(
    (kind: CardKind, option: CardOption | null) => {
      const others = cards.options.filter((item) => item.card.kind === kind).map((item) => item.card.id);
      setSelectedCards((state) => ({ ...state, [kind]: option?.card.id || null }));
      change(
        (offer) => offer.origin !== 'CARD' || !others.includes(offer.source || ''),
        (option?.suggestions || []).map((item) => ({ fieldId: item.fieldId, value: item.value, origin: 'CARD', confidence: item.confidence, source: option!.card.id }))
      );
    },
    [cards.options, change]
  );

  // fichas que o relato já usou: aparecem escolhidas, e a pessoa pode tirar
  useEffect(() => {
    if (!wantedCards.length || !cards.options.length) return;
    for (const option of cards.options) {
      if (wantedCards.includes(option.card.id) && selectedCards[option.card.kind] === undefined) selectCard(option.card.kind, option);
    }
    setWantedCards([]);
  }, [wantedCards, cards.options, selectedCards, selectCard]);

  // ---------------------------------------------------------------- foto e família

  const dropDocument = useCallback(
    (documentId: string) => {
      readTurn.current[documentId] = (readTurn.current[documentId] || 0) + 1;
      setReads(({ [documentId]: _gone, ...rest }) => rest);
      change((offer) => offer.source !== `doc:${documentId}`);
    },
    [change]
  );

  const readDocument = useCallback(
    async (documentId: string, documentName: string, file: File) => {
      dropDocument(documentId);
      if (!READABLE_TYPES.includes(file.type)) {
        setReads((state) => ({ ...state, [documentId]: { state: 'failed', text: 'Arquivo guardado. Só fotos preenchem o pedido, então responda as perguntas no próximo passo.' } }));
        return;
      }
      const turn = readTurn.current[documentId];
      const current = () => alive.current && readTurn.current[documentId] === turn;
      setReads((state) => ({ ...state, [documentId]: { state: 'reading', text: 'Lendo a foto. Você já pode continuar.' } }));
      let status: ReadStatus = { state: 'failed', text: NOT_READ };
      try {
        const reading = await api.readDocument(file, serviceId, documentName);
        if (!current()) return;
        const count = change(
          () => true,
          reading.suggestions.map((item) => ({ fieldId: item.fieldId, value: item.value, origin: 'DOCUMENT', confidence: item.confidence, source: `doc:${documentId}` }))
        );
        if (count) status = { state: 'done', text: count === 1 ? 'Encontramos 1 resposta nesta foto. Você confere no próximo passo.' : `Encontramos ${count} respostas nesta foto. Você confere no próximo passo.` };
        else if (reading.message) status = { state: 'failed', text: reading.message };
      } catch {
        // sem leitura: a foto continua no pedido
      }
      if (current()) setReads((state) => ({ ...state, [documentId]: status }));
    },
    [api, change, dropDocument, serviceId]
  );

  const selectDependent = useCallback(
    (person: Dependent | null) => {
      setDependentId(person?.id || null);
      change(
        (offer) => offer.origin !== 'FAMILY',
        person ? valuesFromDependent([...own.values()], person).map((item) => ({ ...item, origin: 'FAMILY', confidence: 'HIGH', source: person.id })) : []
      );
    },
    [change, own]
  );

  // ---------------------------------------------------------------- começo

  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current) return;
    started.current = true;
    change(
      () => true,
      profileFields.filter((id) => own.has(id)).map((id) => ({ fieldId: id, value: data.current[id], origin: 'PROFILE', confidence: 'HIGH' }))
    );
    const draft = enabled ? readDraft(serviceId, citizenId) : null;
    if (!draft) return;
    if (draft.service?.assisted) takeUnderstood(draft.service);
    if (!draft.complete) void tell(draft.text, true);
  }, [ready, enabled, own, profileFields, serviceId, citizenId, change, takeUnderstood, tell]);

  /** Números para a medição e fichas que ficaram mesmo no pedido */
  const summary = () => {
    let typed = 0;
    let suggested = 0;
    let corrected = 0;
    const usedCards = new Set<string>();
    for (const field of own.values()) {
      const value = data.current[field.id];
      const offers = latest.current.offers[field.id] || [];
      const kept = offers.filter((offer) => sameValue(offer.value, value));
      if (latest.current.offered.has(field.id)) {
        suggested += 1;
        if (!kept.length) corrected += 1;
      } else if (isFilled(value)) typed += 1;
      for (const offer of kept) if (offer.origin === 'CARD' && offer.source) usedCards.add(offer.source);
    }
    return { fieldsTotal: own.size, fieldsTyped: typed, fieldsSuggested: suggested, fieldsCorrected: corrected, usedCards: [...usedCards] };
  };

  return { ...book, answer, tell, story, cards, selectedCards, selectCard, reads, readDocument, dropDocument, dependentId, selectDependent, summary };
}

export type Assist = ReturnType<typeof useAssist>;
