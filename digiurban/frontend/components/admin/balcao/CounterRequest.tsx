'use client'

/**
 * Passo 3 do balcão: preencher, ler para a pessoa e enviar.
 *
 * Quem usa põe `key` com a pessoa e o serviço: trocar um dos dois desmonta tudo
 * (relato, sugestões, fichas e fotos) e resposta atrasada é descartada.
 * Serviço sem ajuda (modo Manual) mostra o mesmo formulário, sem sugestões.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { ArrowRight, FileText, Loader2, Wand2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CardPicker } from '@/components/citizen/cards/CardPicker'
import type { CardDraft, CardKind, CardOption } from '@/components/citizen/cards/card-kinds'
import type { DocumentConfig } from '@/lib/document-utils'
import {
  counterCalls, MAX_TEXT, messageOf, MIN_TEXT, sendCounterMetric, sendCounterRequest, SendError, useCounterApi,
  type CounterCitizen, type CounterService, type Suggestion, type UnderstoodService,
} from './counter-api'
import {
  allowsAnonymous, buildFields, countFields, documentsOf, fieldStates, firstProblem, isAssisted, isEmpty, submission, suggestFromProfile,
  type FieldValue,
} from './counter-form'
import { CounterDocuments, READ_ONLY_DOCUMENT, type DocumentState } from './CounterDocuments'
import { CounterDone } from './CounterDone'
import { CounterFieldRow, keepFocus } from './CounterFieldRow'
import { CounterReview } from './CounterReview'

export interface CounterStatus {
  dirty: boolean
  sending: boolean
  done: boolean
}

interface CounterRequestProps {
  citizen: CounterCitizen
  service: CounterService
  /** o que veio do passo 2, quando o servidor escreveu o relato */
  need: string
  understood: UnderstoodService | null
  /** o serviço já foi definido na busca: não precisa perguntar de novo */
  settled: boolean
  usedAi: boolean
  startedAt: number
  onStatus: (status: CounterStatus) => void
  onCommonForm: () => void
  onSamePerson: () => void
  onNextPerson: () => void
}

const NO_SUGGESTIONS: Suggestion[] = []
/** A ficha só entra pela escolha da pessoa; o documento já está guardado aqui */
const fromText = (service: UnderstoodService | null | undefined) =>
  service?.fields.flatMap((field) => field.suggestions).filter((item) => item.origin === 'TEXT' || item.origin === 'PROFILE') || NO_SUGGESTIONS

export function CounterRequest(props: CounterRequestProps) {
  const { citizen, service, understood, onStatus } = props
  const api = useCounterApi()
  const assisted = isAssisted(service) && !allowsAnonymous(service)
  const fields = useMemo(() => buildFields(service), [service])
  const documents = useMemo(() => documentsOf(service), [service])

  const [description, setDescription] = useState(props.need)
  const [typed, setTyped] = useState<Record<string, FieldValue>>({})
  const typedFirst = useRef(new Set<string>())
  const [profile, setProfile] = useState<Suggestion[]>(NO_SUGGESTIONS)
  const [text, setText] = useState<Suggestion[]>(() => (assisted ? fromText(understood) : NO_SUGGESTIONS))
  const [asking, setAsking] = useState(false)
  const [helpNote, setHelpNote] = useState<string | null>(props.usedAi && assisted ? 'O assistente ajudou a ler o relato. Confira tudo com a pessoa.' : null)
  const [cards, setCards] = useState<CardOption[]>([])
  const [picked, setPicked] = useState<Partial<Record<CardKind, string | null>>>({})
  const [files, setFiles] = useState<Record<string, DocumentState>>({})
  const [read, setRead] = useState<Record<string, Suggestion[]>>({})

  const [step, setStep] = useState<'fill' | 'review'>('fill')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [done, setDone] = useState<{ number: string } | null>(null)
  const [drafts, setDrafts] = useState<CardDraft[]>([])

  const top = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const askTurn = useRef(0)
  const readTurn = useRef<Record<string, number>>({})
  const sendingNow = useRef(false)

  const sources = useMemo(
    () => ({
      profile,
      text,
      cards: cards.filter((option) => picked[option.card.kind] === option.card.id).flatMap((option) => option.suggestions),
      documents: Object.values(read).flat(),
    }),
    [profile, text, cards, picked, read]
  )
  const states = useMemo(() => fieldStates(fields, sources, typed), [fields, sources, typed])

  const dirty = description.trim() !== props.need.trim() || Object.keys(typed).length > 0 || Object.values(files).some((item) => item.file)
  useEffect(() => onStatus({ dirty, sending, done: Boolean(done) }), [onStatus, dirty, sending, done])

  const type = useCallback((fieldId: string, value: FieldValue) => setTyped((state) => ({ ...state, [fieldId]: value })), [])
  const typeIn = (fieldId: string, value: FieldValue) => {
    const known = states.find((state) => state.field.id === fieldId)
    if (known && !known.touched && !known.suggestions.length) typedFirst.current.add(fieldId)
    type(fieldId, value)
  }

  /** Relato → campos. Devolve null se a ajuda falhar: o preenchimento segue à mão. */
  const ask = async (said: string): Promise<UnderstoodService | null> => {
    const mine = ++askTurn.current
    const current = () => alive.current && mine === askTurn.current
    setAsking(true)
    setHelpNote(null)
    try {
      const result = await counterCalls.understand(api, {
        citizenId: citizen.id,
        serviceId: service.id,
        text: said.trim().slice(0, MAX_TEXT),
        documentSuggestions: sources.documents,
        filled: Object.keys(typed).filter((id) => !isEmpty(typed[id])),
      })
      if (!current()) return null
      const found = result.services.find((item) => item.id === service.id) || null
      const suggestions = fromText(found)
      setText(suggestions)
      setHelpNote(
        result.usedAi ? 'O assistente ajudou a ler o relato. Confira tudo com a pessoa.'
        : suggestions.length ? 'Usei o relato para preencher parte dos campos. Confira com a pessoa.'
        : 'Não achei dados para os campos neste relato. Preencha abaixo.'
      )
      return found
    } catch (error) {
      if (current()) setHelpNote(messageOf(error, 'Não consegui ajudar agora. Preencha os campos abaixo.'))
      return null
    } finally {
      if (current()) setAsking(false)
    }
  }

  const started = useRef(false)
  useEffect(() => {
    alive.current = true
    if (!started.current) {
      started.current = true
      api(`/api/admin/citizens/${encodeURIComponent(citizen.id)}`)
        .then((response) => {
          const person = response?.data?.citizen
          if (alive.current && person?.id === citizen.id) setProfile(suggestFromProfile(fields, person))
        })
        .catch(() => undefined)
      if (assisted) void openHelp()
    }
    return () => {
      alive.current = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openHelp() {
    const seen = props.settled ? understood : props.need.trim().length >= MIN_TEXT ? await ask(props.need) : null
    // cada abertura das fichas fica registrada: se já sabemos que não há, não abre
    if (!alive.current || (seen && !seen.usedCards.length && !seen.cardChoices.length)) return
    try {
      const result = await counterCalls.cardsForService(api, citizen.id, service.id)
      if (alive.current) setCards(result.options || [])
    } catch {
      // sem fichas: o pedido segue normalmente
    }
  }

  const confirmCard = async (cardId: string) => {
    await counterCalls.confirmCard(api, citizen.id, cardId)
    if (!alive.current) return
    setCards((list) =>
      list.map((option) => (option.card.id === cardId ? { card: { ...option.card, needsConfirmation: false }, suggestions: option.suggestions.map((item) => ({ ...item, confidence: 'HIGH' as const })) } : option))
    )
  }

  const onFile = async (document: DocumentConfig, file: File | null) => {
    const { name } = document
    const mine = (readTurn.current[name] = (readTurn.current[name] || 0) + 1)
    const current = () => alive.current && mine === readTurn.current[name]
    const isPhoto = Boolean(file && /^image\/(jpeg|png|webp)$/.test(file.type))
    setRead(({ [name]: _old, ...rest }) => rest)
    setFiles((state) => ({
      ...state,
      [name]: { file, reading: assisted && isPhoto, message: assisted && file && !isPhoto ? 'Este tipo de arquivo não é lido. Preencha os campos.' : undefined },
    }))
    if (!assisted || !file || !isPhoto) return
    let message = 'Não consegui ler esta foto. Preencha os campos e continue.'
    try {
      const result = await counterCalls.readDocument(api, { file, serviceId: service.id, document: document === READ_ONLY_DOCUMENT ? '' : name })
      if (!current()) return
      setRead((state) => ({ ...state, [name]: result.suggestions || [] }))
      const count = result.suggestions?.length || 0
      message = count ? `Li o documento: ${count === 1 ? 'achei 1 dado' : `achei ${count} dados`} para os campos. Confira.` : result.message || message
    } catch (error) {
      message = messageOf(error, message)
    }
    if (current()) setFiles((state) => ({ ...state, [name]: { file, message } }))
  }

  const goTop = () => requestAnimationFrame(() => top.current?.scrollIntoView({ block: 'start' }))

  const review = () => {
    const stop = (message: string, elementId: string) => {
      toast.error(message)
      const element = document.getElementById(elementId)
      const folded = element?.closest('details')
      if (folded) folded.open = true
      element?.scrollIntoView({ block: 'center' })
      element?.querySelector<HTMLElement>('input, textarea, select, button')?.focus({ preventScroll: true })
    }
    if (!description.trim()) return stop('Escreva o que a pessoa precisa.', 'balcao-description-box')
    const missing = documents.find((item) => item.required && !files[item.name]?.file)
    if (missing) return stop(`Falta o documento: ${missing.name}.`, `balcao-doc-${missing.name}`)
    const problem = firstProblem(states)
    if (problem) return stop(problem.message, `balcao-field-${problem.fieldId}`)
    setSendError(null)
    setStep('review')
    goTop()
  }

  const send = async () => {
    if (sendingNow.current) return
    sendingNow.current = true
    setSending(true)
    setSendError(null)
    const formData = submission(states)
    try {
      const protocol = await sendCounterRequest({
        serviceId: service.id,
        citizenId: citizen.id,
        description: description.trim(),
        formData,
        files: documents.flatMap((item) => (files[item.name]?.file ? [{ name: item.name, file: files[item.name].file! }] : [])),
        titles: Object.fromEntries(fields.map((field) => [field.id, field.title])),
      })
      sendCounterMetric({ serviceId: service.id, durationMs: Date.now() - props.startedAt, ...countFields(states, typedFirst.current) })
      if (assisted) {
        const used = new Set(states.flatMap((state) => (state.from?.origin === 'CARD' ? [state.field.id] : [])))
        for (const { card, suggestions } of cards) {
          if (picked[card.kind] === card.id && suggestions.some((item) => used.has(item.fieldId)))
            void counterCalls.cardUsed(api, citizen.id, card.id, protocol.id).catch(() => undefined)
        }
        void counterCalls.cardDrafts(api, citizen.id, service.id, formData)
          .then((result) => alive.current && setDrafts(result.drafts || []))
          .catch(() => undefined)
      }
      if (!alive.current) return
      setDone({ number: protocol.number })
      goTop()
    } catch (error) {
      if (alive.current) setSendError(error instanceof SendError ? error.message : 'Não foi possível enviar agora. Tente de novo.')
    } finally {
      sendingNow.current = false
      if (alive.current) setSending(false)
    }
  }

  if (done) {
    return (
      <div ref={top} className="scroll-mt-24">
        <CounterDone
          number={done.number}
          citizenName={citizen.name}
          serviceName={service.name}
          drafts={drafts}
          onSaveCard={(draft) => counterCalls.saveCard(api, citizen.id, { ...draft, serviceId: service.id })}
          onSamePerson={props.onSamePerson}
          onNextPerson={props.onNextPerson}
        />
      </div>
    )
  }

  if (step === 'review') {
    return (
      <div ref={top} className="scroll-mt-24">
        <CounterReview
          citizenName={citizen.name}
          serviceName={service.name}
          departmentName={service.department?.name}
          description={description.trim()}
          states={states}
          documents={documents.filter((item) => files[item.name]?.file).map((item) => item.name)}
          missingDocuments={documents.filter((item) => !files[item.name]?.file).map((item) => item.name)}
          sending={sending}
          error={sendError}
          onBack={() => {
            setStep('fill')
            goTop()
          }}
          onSend={send}
        />
      </div>
    )
  }

  const own = states.filter((state) => !state.field.personal)
  const personal = states.filter((state) => state.field.personal)
  return (
    <div ref={top} className="scroll-mt-24 space-y-5">
      <div id="balcao-description-box" className="scroll-mt-24 space-y-1.5">
        <Label htmlFor="balcao-description">
          O que a pessoa precisa? <span className="text-red-500">*</span>
        </Label>
        <Textarea
          id="balcao-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={4}
          autoComplete="off"
          className="resize-none"
        />
        <p className="text-xs text-gray-500">Este texto vai no pedido.</p>
        {assisted && (
          <Button type="button" size="sm" variant="outline" onClick={() => ask(description)} disabled={asking || description.trim().length < MIN_TEXT}>
            {asking ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="mr-2 h-4 w-4" aria-hidden="true" />}
            {asking ? 'Lendo o relato…' : 'Preencher campos com o relato'}
          </Button>
        )}
        <p role="status" className="text-sm text-gray-600 empty:hidden">{helpNote}</p>
      </div>

      {assisted && (
        <CardPicker
          audience="staff"
          options={cards}
          selected={picked}
          onChange={(kind, option) => setPicked((state) => ({ ...state, [kind]: option?.card.id || null }))}
          onConfirm={confirmCard}
        />
      )}

      <CounterDocuments documents={documents} state={files} onFile={onFile} assisted={assisted} />

      {own.length > 0 && (
        <section className="space-y-5" aria-labelledby="balcao-fields">
          <h2 id="balcao-fields" className="text-base font-semibold text-gray-900">Dados do pedido</h2>
          {own.map((state) => <CounterFieldRow key={state.field.id} state={state} onType={typeIn} />)}
        </section>
      )}

      {personal.length > 0 && (
        <details className="rounded-2xl border px-4">
          <summary className="flex min-h-[44px] cursor-pointer items-center text-sm font-medium text-gray-900">
            Dados da pessoa ({personal.filter((state) => !isEmpty(state.value)).length} de {personal.length} preenchidos)
          </summary>
          <div className="space-y-5 border-t py-4">
            {personal.map((state) => <CounterFieldRow key={state.field.id} state={state} onType={typeIn} />)}
          </div>
        </details>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <Button type="button" variant="outline" onClick={props.onCommonForm}>
          <FileText className="mr-2 h-4 w-4" aria-hidden="true" />
          Usar o formulário comum
        </Button>
        <Button type="button" onMouseDown={keepFocus} onClick={review}>
          Conferir com a pessoa
          <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  )
}
