'use client'

import { confirmDialog } from '@/lib/dialogs'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AI_NOTICE, openBlanks, ReadinessCardData } from './readiness'

/** Textos prontos para a mensagem ao cidadão. Só preenche: quem envia é a pessoa. */
export function ReplyTextPicker({
  card,
  value,
  onChange,
  kinds,
}: {
  card: ReadinessCardData
  value: string
  onChange: (text: string) => void
  /** limita os modelos (na conclusão só cabe o de "Pedido concluído") */
  kinds?: string[]
}) {
  const templates = card.templates.filter((item) => !kinds || kinds.includes(item.kind))
  const options = [
    ...(!kinds && card.reply.source === 'AI' ? [{ kind: 'AI', label: 'Sugestão do assistente', text: card.reply.text }] : []),
    ...templates,
  ]

  const choose = async (text: string) => {
    const typed = value.trim() && !options.some((item) => item.text === value)
    if (typed && !(await confirmDialog('Trocar o texto que você escreveu?\nO texto atual será substituído pelo texto pronto.'))) return
    onChange(text)
  }

  if (!options.length) return null
  if (options.length === 1) {
    return (
      <Button type="button" size="sm" variant="outline" onClick={() => choose(options[0].text)}>
        Usar o texto pronto: {options[0].label}
      </Button>
    )
  }
  return (
    <div className="space-y-2">
      <Label htmlFor="reply-text">Texto pronto (você pode mudar o que quiser)</Label>
      <Select
        value={options.find((item) => item.text === value)?.kind ?? ''}
        onValueChange={(kind) => {
          const chosen = options.find((item) => item.kind === kind)
          if (chosen) void choose(chosen.text)
        }}
      >
        <SelectTrigger id="reply-text">
          <SelectValue placeholder="Escolher um texto pronto" />
        </SelectTrigger>
        <SelectContent>
          {options.map((item) => (
            <SelectItem key={item.kind} value={item.kind}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {!kinds && card.reply.source === 'AI' && value === card.reply.text && <p className="text-sm text-muted-foreground">{AI_NOTICE}</p>}
    </div>
  )
}

/** Avisa os trechos a completar. Quem usa também trava o envio com `openBlanks`. */
export function BlanksNotice({ text }: { text: string }) {
  const blanks = openBlanks(text)
  if (!blanks.length) return null
  return (
    <div role="status" className="rounded-md border p-3 text-sm">
      <p className="font-medium text-foreground">Complete antes de enviar:</p>
      <ul className="mt-1 list-inside list-disc text-muted-foreground">
        {blanks.map((blank) => (
          <li key={blank}>{blank.slice(1, -1)}</li>
        ))}
      </ul>
    </div>
  )
}
