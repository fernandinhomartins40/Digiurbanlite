/**
 * Formulário do pedido no balcão: campos, sugestões e o que vai no envio.
 * Regras puras, sem tela.
 *
 * O que o servidor digitou (`typed`) vale sempre. Sugestão só preenche campo em
 * que ninguém mexeu; valores diferentes aparecem lado a lado para a pessoa escolher.
 */

import { extractFieldsFromSchema } from '@/lib/schema-field-extractor'
import { brazilianDateToISO, prefillFormData } from '@/lib/form-prefill-mapper'
import { normalizeRequiredDocuments } from '@/lib/normalize-documents'
import { normalizeDocumentConfig, type DocumentConfig } from '@/lib/document-utils'
import type { CounterMetric, CounterService, Suggestion } from './counter-api'

export type FieldValue = string | number | boolean | string[]

export interface CounterField {
  id: string
  title: string
  required: boolean
  /** dado do cadastro da pessoa (citizen_*) */
  personal: boolean
  kind: 'text' | 'number' | 'date' | 'boolean' | 'list'
  /** definição para o ServiceFormField */
  view: any
}

export const ORIGIN_LABEL: Record<Suggestion['origin'], string> = {
  PROFILE: 'do cadastro',
  CARD: 'dos dados guardados',
  DOCUMENT: 'do documento',
  TEXT: 'do relato',
}

/** Inscrição em programa ou curso: a escolha do programa só existe no formulário comum */
const PROGRAM_TYPES = ['INSCRICAO_PROGRAMA_RURAL', 'INSCRICAO_CURSO_RURAL', 'INSCRICAO_OFICINA_CULTURAL']
export const isProgram = (service: CounterService) => PROGRAM_TYPES.includes(service.moduleType || '')

export const isAssisted = (service: CounterService) => service.assistMode === 'ASSISTED' || service.assistMode === 'READY'

const plain = (value: unknown) =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()

const propsOf = (service: CounterService): Record<string, any> => {
  const schema = service.formSchema
  if (!schema || typeof schema !== 'object') return {}
  if (schema.properties && typeof schema.properties === 'object') return schema.properties
  const list: any[] = Array.isArray(schema.fields) ? schema.fields : []
  return Object.fromEntries(list.filter((field) => field?.id).map((field) => [field.id, field]))
}

/** Denúncia que pode ser anônima: sem ficha e sem assistente */
export const allowsAnonymous = (service: CounterService) =>
  [service.name, service.moduleType, ...Object.entries(propsOf(service)).flatMap(([id, prop]) => [id, prop?.title, prop?.label])].some((name) =>
    plain(name).includes('anonim')
  )

const optionText = (option: any) => String(option && typeof option === 'object' ? option.value ?? option.label ?? '' : option)

export function buildFields(service: CounterService): CounterField[] {
  const schema = service.formSchema || {}
  const listed = new Map<string, any>((Array.isArray(schema.fields) ? schema.fields : []).map((field: any) => [field?.id, field]))
  const required = new Set<string>(Array.isArray(schema.required) ? schema.required : [])
  const enabled: string[] | null = Array.isArray(service.formFieldsConfig)
    ? service.formFieldsConfig.filter((field: any) => field?.enabled === true).map((field: any) => field.id)
    : Array.isArray(service.enabledFields)
      ? service.enabledFields
      : null

  const own: CounterField[] = []
  const personalIds: string[] = Array.isArray(schema.citizenFields) ? [...schema.citizenFields] : []
  for (const [id, definition] of Object.entries(propsOf(service))) {
    if (!definition || typeof definition !== 'object' || id === '_meta' || (enabled && !enabled.includes(id))) continue
    if (id.toLowerCase().startsWith('citizen_')) {
      personalIds.push(id)
      continue
    }
    const extra = listed.get(id) || {}
    const prop = { ...extra, ...definition }
    const types = [definition.type, extra.type]
    if (types.includes('object')) continue
    const choices = [prop.enum, prop.options].find((item) => Array.isArray(item) && item.length)
    const listChoices = Array.isArray(prop.items?.enum) ? prop.items.enum.map(optionText) : null
    const kind: CounterField['kind'] =
      types.includes('array') ? 'list'
      : types.includes('boolean') || (types.includes('checkbox') && !choices) ? 'boolean'
      : prop.format === 'date' || types.includes('date') ? 'date'
      : types.includes('number') || types.includes('integer') ? 'number'
      : 'text'
    const title = String(prop.title || prop.label || id)
    const isRequired = required.has(id) || extra.required === true || definition.required === true
    own.push({
      id,
      title,
      required: isRequired,
      personal: false,
      kind,
      view: {
        id,
        label: title,
        required: isRequired,
        placeholder: prop.description || prop.placeholder || (prop.format === 'time' ? 'Exemplo: 14:30' : undefined),
        type:
          choices || listChoices ? 'select'
          : kind === 'number' ? 'number'
          : prop.format === 'email' || types.includes('email') ? 'email'
          : prop.widget === 'textarea' || types.includes('textarea') || kind === 'list' ? 'textarea'
          : 'text',
        options: choices?.map(optionText),
        items: listChoices ? { enum: listChoices } : undefined,
        mask: kind === 'date' ? 'date' : ['cpf', 'phone', 'cep'].includes(prop.mask) ? prop.mask : undefined,
        minLength: prop.minLength,
        maxLength: prop.maxLength,
        min: prop.minimum ?? prop.min,
        max: prop.maximum ?? prop.max,
      },
    })
  }

  const personal = extractFieldsFromSchema({ fields: [], citizenFields: [...new Set(personalIds.map((id) => id.toLowerCase()))] })
  return [
    ...own,
    ...personal.map((field): CounterField => ({
      id: field.id,
      title: field.label,
      required: false, // o servidor completa pelo cadastro
      personal: true,
      kind: 'text',
      view: { ...field, required: false, placeholder: undefined },
    })),
  ]
}

export function documentsOf(service: CounterService): DocumentConfig[] {
  if (!service.requiresDocuments) return []
  return normalizeRequiredDocuments(service.requiredDocuments).map(normalizeDocumentConfig)
}

export const isEmpty = (value: unknown) => value === undefined || value === null || (Array.isArray(value) ? !value.length : String(value).trim() === '')

/** "123.456" e "123456" são o mesmo valor; maiúscula e acento não contam */
const keyOf = (value: unknown) => plain(value).replace(/[^a-z0-9]/g, '') || plain(value).trim()

/** Do formato do servidor para o da tela; null = não serve para este campo */
function toView(field: CounterField, value: unknown): string | number | boolean | null {
  if (isEmpty(value) || Array.isArray(value) || field.kind === 'list') return null
  if (field.kind === 'boolean') return typeof value === 'boolean' ? value : null
  if (field.kind === 'date') {
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value))
    if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`
    return /^\d{2}\/\d{2}\/\d{4}$/.test(String(value)) ? String(value) : null
  }
  if (field.kind === 'number') return Number.isFinite(Number(value)) ? Number(value) : null
  const text = String(value)
  if (field.view.options?.length) return field.view.options.find((option: string) => keyOf(option) === keyOf(text)) ?? null
  return field.view.maxLength && text.length > field.view.maxLength ? null : text
}

/** O que o cadastro da pessoa já responde (igual ao formulário comum) */
export function suggestFromProfile(fields: CounterField[], citizen: any): Suggestion[] {
  if (!citizen?.id) return []
  const data = prefillFormData(fields.map((field) => ({ ...field.view, type: 'text' })), citizen)
  return Object.entries(data).flatMap(([fieldId, value]) =>
    isEmpty(value) || value === 0 || value === false ? [] : [{ fieldId, value, origin: 'PROFILE' as const, confidence: 'HIGH' as const }]
  )
}

export interface Sources {
  /** cadastro, lido na tela */
  profile: Suggestion[]
  /** do relato (e o endereço do cadastro que o relato citou) */
  text: Suggestion[]
  cards: Suggestion[]
  documents: Suggestion[]
}

export interface FieldState {
  field: CounterField
  value: FieldValue | undefined
  touched: boolean
  suggestions: Suggestion[]
  /** origem do valor que está no campo; null = digitado */
  from: Suggestion | null
  /** sem valor porque há mais de um possível */
  conflict: boolean
}

export function fieldStates(fields: CounterField[], sources: Sources, typed: Record<string, FieldValue>): FieldState[] {
  return fields.map((field) => {
    const of = (list: Suggestion[]) => list.filter((item) => item.fieldId === field.id)
    const said = of(sources.text)
    // o relato diz de qual endereço do cadastro se trata: vale mais que o palpite geral
    const profile = said.some((item) => item.origin === 'PROFILE') ? [] : of(sources.profile)
    const suggestions: Suggestion[] = []
    for (const item of [...of(sources.cards), ...profile, ...of(sources.documents), ...said]) {
      const value = toView(field, item.value)
      if (value === null) continue
      const same = suggestions.find((other) => keyOf(other.value) === keyOf(value))
      if (!same) suggestions.push({ ...item, value })
      else if (item.confidence === 'HIGH') same.confidence = 'HIGH'
    }
    const touched = field.id in typed
    if (touched) {
      const value = typed[field.id]
      return { field, value, touched, suggestions, conflict: false, from: isEmpty(value) ? null : suggestions.find((item) => keyOf(item.value) === keyOf(value)) || null }
    }
    // a ficha foi escolhida pela pessoa: ela preenche e o resto fica como opção
    const cards = suggestions.filter((item) => item.origin === 'CARD')
    const only = cards.length === 1 ? cards[0] : suggestions.length === 1 ? suggestions[0] : null
    return { field, value: only?.value, touched, suggestions, from: only, conflict: !only && suggestions.length > 1 }
  })
}

const isoDate = (value: unknown) => {
  const iso = brazilianDateToISO(String(value))
  const date = iso ? new Date(`${iso}T00:00:00Z`) : null
  return date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : ''
}

/** O primeiro problema do formulário, em frase, e onde ele está */
export function firstProblem(states: FieldState[]): { fieldId: string; message: string } | null {
  for (const { field, value, conflict } of states) {
    const problem = (message: string) => ({ fieldId: field.id, message })
    if (conflict) return problem(`Escolha o valor certo em "${field.title}".`)
    if (isEmpty(value)) {
      if (field.required) return problem(`Falta preencher "${field.title}".`)
      continue
    }
    if (field.kind === 'date' && !isoDate(value)) return problem(`Confira a data em "${field.title}". Use dia, mês e ano.`)
    if (field.kind === 'number') {
      const number = Number(value)
      const { min, max } = field.view
      if (!Number.isFinite(number)) return problem(`Em "${field.title}", escreva só o número.`)
      if (min !== undefined && number < min) return problem(`Em "${field.title}", o menor valor é ${min}.`)
      if (max !== undefined && number > max) return problem(`Em "${field.title}", o maior valor é ${max}.`)
    }
    if (field.kind === 'text' && !field.personal && !field.view.options?.length) {
      const size = String(value).trim().length
      if (field.view.minLength && size < field.view.minLength) return problem(`Escreva um pouco mais em "${field.title}" (pelo menos ${field.view.minLength} letras).`)
      if (field.view.maxLength && size > field.view.maxLength) return problem(`O texto de "${field.title}" ficou longo. Use até ${field.view.maxLength} letras.`)
    }
  }
  return null
}

/** Só o que foi preenchido, no formato que o servidor confere */
export function submission(states: FieldState[]): Record<string, unknown> {
  const data: Record<string, unknown> = {}
  for (const { field, value } of states) {
    if (isEmpty(value)) continue
    if (field.kind === 'date') data[field.id] = isoDate(value)
    else if (field.kind === 'number') data[field.id] = Number(value)
    else if (field.kind === 'list') data[field.id] = Array.isArray(value) ? value : String(value).split(/[,\n]/).map((item) => item.trim()).filter(Boolean)
    else data[field.id] = typeof value === 'string' ? value.trim() : value
  }
  return data
}

export const showValue = (value: FieldValue | undefined) =>
  value === true ? 'Sim' : value === false ? 'Não' : Array.isArray(value) ? value.join(', ') : String(value ?? '')

/** `typedFirst`: campos que o servidor preencheu antes de haver qualquer sugestão */
export function countFields(states: FieldState[], typedFirst: ReadonlySet<string>): Pick<CounterMetric, 'fieldsTotal' | 'fieldsTyped' | 'fieldsSuggested' | 'fieldsCorrected'> {
  let fieldsTyped = 0
  let fieldsSuggested = 0
  let fieldsCorrected = 0
  for (const { field, value, suggestions, from } of states) {
    if (suggestions.length && !typedFirst.has(field.id)) {
      fieldsSuggested++
      if (!from) fieldsCorrected++
    } else if (!isEmpty(value)) fieldsTyped++
  }
  return { fieldsTotal: states.length, fieldsTyped, fieldsSuggested, fieldsCorrected }
}
