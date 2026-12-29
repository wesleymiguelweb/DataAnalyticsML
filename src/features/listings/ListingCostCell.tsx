import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { api } from '../../lib/api'
import { formatDate, formatDecimal } from '../../lib/format'
import { parseCostInput, type InputName } from './costInput'

export type { InputName }

/** Um dos três campos de um anúncio: de onde vem o valor e se aceita digitação (a planilha, quando traz o dado, trava o campo). */
export type CostInfo = {
  value: string | null
  source: 'planilha' | 'manual' | null
  valid_from: string | null
  editable: boolean
  locked_reason: string | null
  /** Taxa fixa já somada na tarifa da planilha de vendas. */
  included: boolean
  /** Custo: quantos anúncios compartilham o SKU (o custo é por SKU). */
  shared_with?: number
  /** Modo privado: o servidor trocou o valor por "••••••" e travou o campo. */
  masked?: boolean
}

export type CostInputs = Record<InputName, CostInfo>

const META: Record<InputName, { caption: string; unit: string; aria: string }> = {
  unit_cost: { caption: 'Custo', unit: 'R$', aria: 'Custo do produto por unidade, em reais' },
  fee_rate: { caption: 'Tarifa', unit: '%', aria: 'Tarifa de venda, em porcentagem do preço' },
  fixed_fee: { caption: 'Taxa', unit: 'R$', aria: 'Taxa fixa por unidade vendida, em reais' },
}
const ORDER: InputName[] = ['unit_cost', 'fee_rate', 'fixed_fee']

/** Valor do servidor para o campo: 2 casas, e até 4 só quando o valor tem. */
function show(value: string | null): string {
  if (value === null) return ''
  const four = formatDecimal(value, 4)
  if (four === null) return ''
  return four.replace(/(,\d\d)(\d*?)0*$/, '$1$2')
}

const sameNumber = (a: string, b: string) => Number(a) === Number(b)

type Message = { kind: 'saving' | 'saved' | 'error'; text: string }

function LockedField({ name, info }: { name: InputName; info: CostInfo }) {
  const meta = META[name]
  const shown = info.masked
    ? '••••••'
    : info.included
    ? 'na tarifa'
    : info.value !== null
      ? show(info.value)
      : name === 'unit_cost' ? 'sem SKU' : '—'
  return (
    <span className="lp-cost is-locked" title={info.locked_reason ?? undefined}>
      <small>{meta.caption}</small>
      <span className="lp-cost-box">
        <span className="lp-cost-fixed">{shown}</span>
        {info.source === 'planilha' && info.value !== null && !info.masked && <em>planilha</em>}
      </span>
    </span>
  )
}

function EditableField({ name, info, label, onCommit }: {
  name: InputName
  info: CostInfo
  label: string
  onCommit: (name: InputName, text: string, info: CostInfo) => void
}) {
  const meta = META[name]
  // O rascunho vale enquanto o valor do servidor é o mesmo de quando a digitação começou. Quando o valor salvo
  // chega pela nova consulta, o rascunho fica velho e some sozinho (sem efeito, sem piscar o valor antigo).
  const [draft, setDraft] = useState<{ text: string; base: string | null } | null>(null)
  const text = draft !== null && draft.base === info.value ? draft.text : show(info.value)
  const shared = name === 'unit_cost' && (info.shared_with ?? 0) > 1 ? info.shared_with : null
  const hint = info.source === 'manual' && info.valid_from
    ? `Digitado. Vale a partir de ${formatDate(info.valid_from)} e fica no histórico; para mudar, digite o novo valor.`
    : 'Sem dado na planilha: digite para completar. Vale a partir do início do período do relatório.'
  return (
    <label className={`lp-cost${info.source === 'manual' ? ' is-manual' : ''}`} title={shared ? `Custo por SKU: vale para os ${shared} anúncios com este SKU. ${hint}` : hint}>
      <small>{meta.caption}{shared && <b>×{shared}</b>}</small>
      <span className="lp-cost-box">
        <i aria-hidden="true">{meta.unit}</i>
        <input
          inputMode="decimal"
          autoComplete="off"
          placeholder="—"
          value={text}
          aria-label={`${meta.aria}. ${label}`}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft({ text: event.target.value, base: info.value })}
          onBlur={() => { if (draft !== null && draft.base === info.value) onCommit(name, draft.text, info) }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }}
        />
      </span>
    </label>
  )
}

/**
 * Custo do produto, tarifa e taxa fixa de um anúncio. A planilha manda: onde ela traz o dado o campo fica travado e
 * mostra a origem; onde não traz, aceita digitação. O digitado é versionado no servidor (corrigir substitui, apagar não
 * existe), vale a partir do início do período do relatório e já entra no custo por SKU que a DRE lê.
 */
export function ListingCostCell({ listingId, variation, period, inputs, label }: {
  listingId: string
  variation: string | null
  /** AAAA-MM-DD_AAAA-MM-DD, o período do relatório que está na tela. */
  period: string
  inputs: CostInputs
  label: string
}) {
  const queryClient = useQueryClient()
  const [message, setMessage] = useState<Message | null>(null)
  const save = useMutation({
    mutationFn: (vars: { field: InputName; value: string }) =>
      api('/api/v1/listings/inputs', {
        method: 'PUT',
        body: JSON.stringify({ listing_id: listingId, variation, period, field: vars.field, value: vars.value }),
      }),
    onMutate: () => setMessage({ kind: 'saving', text: 'Salvando…' }),
    onSuccess: async () => {
      setMessage({ kind: 'saved', text: 'Salvo' })
      window.setTimeout(() => setMessage((current) => (current?.kind === 'saved' ? null : current)), 2500)
      await queryClient.invalidateQueries({ queryKey: ['listing-performance'] }, { cancelRefetch: false })
    },
    onError: (error: Error) => setMessage({ kind: 'error', text: error.message }),
  })

  const commit = (name: InputName, text: string, info: CostInfo) => {
    const parsed = parseCostInput(text, name)
    if (parsed === 'invalid') {
      setMessage({ kind: 'error', text: `${META[name].caption}: use um número, por exemplo 12,50.` })
      return
    }
    if (parsed === null) {
      // Valor salvo não se apaga (fica no histórico): só se corrige digitando o valor certo.
      if (info.value !== null) setMessage({ kind: 'error', text: `${META[name].caption}: não dá para apagar um valor salvo. Digite o valor correto.` })
      return
    }
    if (info.value !== null && sameNumber(info.value, parsed)) return
    save.mutate({ field: name, value: parsed })
  }

  return (
    <div className="lp-costs">
      <div className="lp-costs-row">
        {ORDER.map((name) => (
          inputs[name].editable
            ? <EditableField key={name} name={name} info={inputs[name]} label={label} onCommit={commit} />
            : <LockedField key={name} name={name} info={inputs[name]} />
        ))}
      </div>
      {message && <small className={`lp-cost-msg is-${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</small>}
    </div>
  )
}
