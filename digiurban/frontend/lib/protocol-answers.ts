import { formatValue } from '@/components/ui/modern-masked-input'
import { extractFieldsFromSchema } from '@/lib/schema-field-extractor'

export interface ProtocolAnswer { key: string; label: string; value: string }

/** Valor em texto simples. Data gravada como aaaa-mm-dd aparece como dd/mm/aaaa */
function textOf(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Sim' : 'Não'
  if (Array.isArray(value)) return value.filter((item) => typeof item !== 'object').join(', ')
  if (value === null || value === undefined || typeof value === 'object') return ''
  const date = /^(\d{4})-(\d{2})-(\d{2})(T|$)/.exec(String(value))
  return date ? `${date[3]}/${date[2]}/${date[1]}` : String(value).trim()
}

/** Só o que a pessoa respondeu, com o título da pergunta. Código interno e dado do cadastro ficam de fora. */
export function protocolAnswers(formSchema: unknown, customData?: Record<string, unknown> | null): ProtocolAnswer[] {
  const data = customData || {}
  return extractFieldsFromSchema(formSchema as any)
    .filter((field) => !field.id.toLowerCase().startsWith('citizen_'))
    .map((field) => {
      const value = textOf(data[field.id])
      return { key: field.id, label: field.label, value: /\bcnpj\b/i.test(field.label) && /^\d{14}$/.test(value) ? formatValue(value, 'cnpj') : value }
    })
    .filter((answer) => answer.value)
}
