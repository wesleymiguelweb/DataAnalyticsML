import { useMemo, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Trash2 } from 'lucide-react'
import { Chart } from '../../design-system/Chart'
import { Callout, EmptyState, SegmentedControl, SourceNote, StatusPill, type Tone } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { api } from '../../lib/api'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatDateTime, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import { CampaignDiagnosisView } from '../management/CampaignDiagnosisView'
import { AccountWhy } from './AccountWhy'
import { AdjustmentForm } from './AdjustmentForm'
import { GoalGapDetail, RoasGoalPanel } from './RoasGoalPanel'
import { showSetting, type AdjustmentPlan, type AdjustmentRow, type Goal, type PlanCampaign } from './adjustmentModel'

type Plan = Extract<AdjustmentPlan, { status: 'ok' }>
const CARD = 'rounded-md border border-line bg-surface p-4'
const TH = 'px-3 py-2 text-left text-xs font-semibold text-muted'
const TD = 'px-3 py-2 align-top text-sm text-ink'
const GROUP: Record<PlanCampaign['group'], { label: string; tone: Tone }> = {
  ajustar: { label: 'Ajustar', tone: 'warning' }, observar: { label: 'Observar', tone: 'info' }, aguardar: { label: 'Aguardar', tone: 'neutral' }, manter: { label: 'Manter', tone: 'positive' },
}
const VERDICT: Record<string, { label: string; tone: Tone }> = {
  aguardando: { label: 'Em observação', tone: 'info' }, sem_dados: { label: 'Falta relatório', tone: 'neutral' }, inconclusivo: { label: 'Inconclusivo', tone: 'neutral' },
  valeu: { label: 'Valeu', tone: 'positive' }, nao_valeu: { label: 'Não valeu', tone: 'negative' }, sem_margem: { label: 'Depende da margem', tone: 'warning' },
}
const GOALS: Array<{ value: Goal; label: string }> = [{ value: 'receita', label: 'Crescer receita' }, { value: 'margem', label: 'Proteger margem' }]
const pct = (v: string | null, decimals = 0) => formatPercent(v, { decimals })
const signed = (v: string) => formatPercent(v, { decimals: 0, signed: true })

function useGoal() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { campaign: string; goal: Goal }) => api('/api/v1/management/ads-adjustments/goal', { method: 'PUT', body: JSON.stringify(body) }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['ads-adjustments'] }, { cancelRefetch: false }),
  })
}

function Why({ item }: { item: PlanCampaign }) {
  if (!item.why) return null
  return (
    <p className="m-0 text-sm text-muted">
      ROAS {signed(item.why.change_pct)} contra o ciclo anterior{item.why.noisy ? ', dentro da oscilação normal' : ''}: {item.why.parts.map((p) => `${p.label} ${signed(p.change_pct)}`).join(', ')}.
    </p>
  )
}

/** Causa provável contra o próprio histórico da campanha; o servidor só aponta quando a diferença passa da oscilação normal. */
function Symptom({ item }: { item: PlanCampaign }) {
  if (!item.symptom || item.symptom.id === 'nenhum') return null
  return <p className="m-0 text-sm text-ink"><strong>{item.symptom.label}.</strong> <span className="text-muted">{item.symptom.text}</span></p>
}

function FixFirst({ item }: { item: PlanCampaign }) {
  if (item.fix_first.length === 0) return null
  return (
    <div>
      <strong className="text-sm text-ink">Corrija antes de dar mais alcance</strong>
      <ul className="m-0 mt-1 flex flex-col gap-1 pl-5 text-sm text-ink">
        {item.fix_first.map((f) => <li key={f.listing_id}>{f.title ?? `MLB${f.listing_id}`} <span className="text-muted">({formatMoney(f.spend)} gastos{f.fails.length > 0 && `; reprovado em ${f.fails.join(', ').toLowerCase()}`})</span></li>)}
      </ul>
    </div>
  )
}

function Facts({ item }: { item: PlanCampaign }) {
  const facts = [
    { label: 'ROAS, anterior e atual', value: `${formatMultiple(item.previous.roas)} → ${formatMultiple(item.current.roas)}`, foot: `meta ${formatMultiple(item.target)}${item.current.roas_direct !== null ? ` · ${formatMultiple(item.current.roas_direct)} só com vendas diretas` : ''}${item.floor_roas ? ` · equilíbrio ${formatMultiple(item.floor_roas)}${item.margin_estimated ? ' (estimado)' : ''}` : ''}` },
    { label: 'Gasto por dia', value: formatMoney(item.current.spend_day), foot: `${pct(item.current.budget_use_pct)} de ${formatMoney(item.budget)}` },
    { label: 'Impressões perdidas', value: item.current.lost_rank_pct === null ? 'sem dado' : `${pct(item.current.lost_rank_pct)} por classificação`, foot: item.current.lost_budget_pct === null ? '' : `${pct(item.current.lost_budget_pct)} por orçamento` },
    { label: 'Pedidos em 14 dias', value: String(item.current.orders ?? 'sem dado'), foot: `${item.previous.orders ?? 'sem dado'} no ciclo anterior` },
  ]
  return (
    <dl className="m-0 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
      {facts.map((f) => (
        <div key={f.label} className="flex flex-col">
          <dt className="text-xs text-muted">{f.label}</dt>
          <dd className="m-0 text-sm font-semibold text-ink tabular-nums">{f.value}</dd>
          <dd className="m-0 text-xs text-muted">{f.foot}</dd>
        </div>
      ))}
    </dl>
  )
}

/** De onde o ROAS objetivo deveria nascer: a margem dos produtos vendidos na campanha. */
function TargetFromMargin({ item }: { item: PlanCampaign }) {
  const p = item.target_path
  if (!p) return null
  if (p.equilibrium === null) return <p className="m-0 text-sm text-muted"><strong className="text-ink">Alvo pela margem: falta custo ou imposto.</strong> Cadastre a alíquota e o custo dos produtos que somam metade da receita de Ads desta campanha para ver o ROAS de equilíbrio e até onde a meta pode descer.</p>
  if (p.lowest === null) return null
  return (
    <p className="m-0 text-sm text-ink">
      <strong>Alvo pela margem:</strong> equilíbrio {formatMultiple(p.equilibrium)}, menor meta com lucro {formatMultiple(p.lowest)}, realizado {formatMultiple(p.realized)} em dois ciclos, meta atual {formatMultiple(item.target)}.
      {p.steps !== null && p.steps > 0 && <span className="text-muted"> São pelo menos {p.steps} {p.steps === 1 ? 'redução' : 'reduções'} de 20%, uma por ciclo, até o mínimo. Pare antes se a receita a mais deixar de pagar o gasto a mais.</span>}
    </p>
  )
}

function AdjustCard({ item, plan }: { item: PlanCampaign; plan: Plan }) {
  const [open, setOpen] = useState(false)
  const goal = useGoal()
  const change = item.change
  const grows = change !== null && (change.kind === 'orcamento') === (Number(change.change_pct) > 0)
  return (
    <article className={`${CARD} flex flex-col gap-3`} aria-label={`${item.campaign}: ${item.title}`}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm text-muted">{item.campaign}</span>
          <h4 className="m-0 text-base font-bold text-ink">{item.title}</h4>
        </div>
        <SegmentedControl ariaLabel={`Objetivo de ${item.campaign}`} options={GOALS} value={item.goal} onChange={(next) => goal.mutate({ campaign: item.campaign, goal: next })} />
      </header>
      {change && (
        <p className="m-0 flex flex-wrap items-baseline gap-2 text-ink">
          <span className="text-sm text-muted">{change.label}</span>
          <span className="text-lg tabular-nums">{showSetting(change.kind, change.from)}</span>
          <ArrowRight size={16} aria-label="para" className="self-center text-muted" />
          <strong className="text-2xl tabular-nums">{showSetting(change.kind, change.to)}</strong>
          <span className="text-sm text-muted">({signed(change.change_pct)})</span>
        </p>
      )}
      <p className="m-0 text-sm leading-relaxed text-ink">{item.reason}</p>
      <GoalGapDetail item={item} />
      <TargetFromMargin item={item} />
      <Facts item={item} />
      <Why item={item} />
      <Symptom item={item} />
      <FixFirst item={item} />
      {item.mismatch && <Callout tone="warning" title="Registro e relatório não batem">{item.mismatch}</Callout>}
      {item.checks.length > 0 && (
        <div>
          <strong className="text-sm text-ink">Antes de aplicar</strong>
          <ul className="m-0 mt-1 flex flex-col gap-1 pl-5 text-sm text-ink">{item.checks.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
      {item.how && item.how.length > 0 && (
        <div>
          <strong className="text-sm text-ink">Como aplicar</strong>
          <ol className="m-0 mt-1 flex flex-col gap-1 pl-5 text-sm text-ink">{item.how.map((step) => <li key={step}>{step}</li>)}</ol>
        </div>
      )}
      {goal.isError && <p role="alert" className="m-0 text-sm text-negative">{goal.error.message}</p>}
      {change && (open
        ? <AdjustmentForm campaigns={plan.campaigns} suggestion={{ campaign: item.campaign, kind: change.kind, from: change.from, to: change.to, rule: item.code, grows }} onDone={() => setOpen(false)} />
        : <button type="button" className="secondary-button self-start" onClick={() => setOpen(true)}>Já apliquei no Mercado Livre</button>)}
    </article>
  )
}

function Limits({ campaigns }: { campaigns: PlanCampaign[] }) {
  const c = PALETTES[useThemeMode()]
  const rows = useMemo(() => campaigns.filter((i) => i.current.won_pct !== null).sort((a, b) => Number(a.current.spend) - Number(b.current.spend)), [campaigns])
  const parts = useMemo(() => [
    { name: 'Impressões obtidas', key: 'won_pct', color: c.s1 }, { name: 'Perdidas por orçamento', key: 'lost_budget_pct', color: c.s3 }, { name: 'Perdidas por classificação', key: 'lost_rank_pct', color: c.n300 },
  ] as const, [c])
  const option = useMemo(() => ({
    grid: { left: 8, right: 16, top: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => (v == null ? 'sem dado' : formatPercent(String(v), { decimals: 0 })) },
    xAxis: { type: 'value', max: 100, axisLabel: { color: c.n500, formatter: '{value}%' }, splitLine: { lineStyle: { color: c.n150 } } },
    yAxis: { type: 'category', data: rows.map((r) => r.campaign), axisLabel: { color: c.n500, width: 130, overflow: 'truncate' }, axisTick: { show: false } },
    series: parts.map((p) => ({ name: p.name, type: 'bar', stack: 'parcela', barMaxWidth: 18, data: rows.map((r) => r.current[p.key]), itemStyle: { color: p.color, borderColor: c.white, borderWidth: 1 } })),
  }), [rows, parts, c])
  if (rows.length === 0) return null
  return (
    <section className={`${CARD} flex flex-col gap-3`} aria-labelledby="plan-limits">
      <div>
        <h3 id="plan-limits" className="m-0 text-base font-bold text-ink">O que limita cada campanha</h3>
        <p className="m-0 text-sm text-muted">Mais orçamento só ajuda onde a perda por orçamento é grande. Perda por classificação se resolve com meta, preço e qualidade do anúncio. Da que mais gasta para a que menos gasta.</p>
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-xs text-muted">
        {parts.map((p) => <li key={p.key} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />{p.name}</li>)}
      </ul>
      <Chart label="Por campanha, porcentagem das impressões disputadas que foram obtidas, perdidas por orçamento e perdidas por classificação no ciclo atual" option={option} style={{ height: 40 + rows.length * 30 }} />
    </section>
  )
}

function Others({ campaigns }: { campaigns: PlanCampaign[] }) {
  const goal = useGoal()
  if (campaigns.length === 0) return null
  return (
    <section className="flex flex-col gap-3" aria-labelledby="plan-others">
      <div>
        <h3 id="plan-others" className="m-0 text-lg font-bold text-ink">Não mexer agora</h3>
        <p className="m-0 text-sm text-muted">Saber onde não mexer vale tanto quanto o ajuste: cada mudança sem base reinicia o relógio de 14 dias.</p>
      </div>
      <div className={`${CARD} overflow-x-auto p-0`}>
        <table className="w-full min-w-[720px] border-collapse">
          <caption className="sr-only">Campanhas sem ajuste neste ciclo e o motivo</caption>
          <thead><tr className="border-b border-line"><th className={TH}>Campanha</th><th className={TH}>Situação</th><th className={TH}>Motivo</th><th className={TH}>ROAS</th><th className={TH}>Objetivo</th></tr></thead>
          <tbody>
            {campaigns.map((i) => (
              <tr key={i.campaign} className="border-b border-line last:border-0">
                <td className={`${TD} font-semibold`}>{i.campaign}</td>
                <td className={TD}><StatusPill tone={GROUP[i.group].tone}>{GROUP[i.group].label}</StatusPill></td>
                <td className={TD}><strong>{i.title}.</strong> {i.reason}{i.mismatch && <span className="block text-negative">{i.mismatch}</span>}{i.code === 'um_ciclo' && <Why item={i} />}{i.group === 'observar' && <Symptom item={i} />}</td>
                <td className={`${TD} whitespace-nowrap tabular-nums`}>{formatMultiple(i.previous.roas)} → {formatMultiple(i.current.roas)}<small className="block text-xs text-muted">meta {formatMultiple(i.target)}{i.goal_gap?.current.gap_pct ? ` (${formatPercent(i.goal_gap.current.gap_pct, { decimals: 0, signed: true })})` : ''}</small></td>
                <td className={TD}>
                  <select aria-label={`Objetivo de ${i.campaign}`} value={i.goal} onChange={(e) => goal.mutate({ campaign: i.campaign, goal: e.target.value as Goal })} className="h-8 rounded-sm border border-line-strong bg-surface px-1 text-xs text-ink">
                    {GOALS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function History({ rows, campaigns }: { rows: AdjustmentRow[]; campaigns: PlanCampaign[] }) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/v1/management/ads-adjustments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['ads-adjustments'] }, { cancelRefetch: false }),
  })
  return (
    <section className="flex flex-col gap-3" aria-labelledby="plan-history">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="plan-history" className="m-0 text-lg font-bold text-ink">Ajustes feitos e o que aconteceu</h3>
          <p className="m-0 text-sm text-muted">Compara 14 dias antes com 14 depois e desconta o que as campanhas sem ajuste fizeram no mesmo período.</p>
        </div>
        {campaigns.length > 0 && <button type="button" className="secondary-button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Fechar' : 'Registrar outro ajuste'}</button>}
      </div>
      {open && <AdjustmentForm campaigns={campaigns} onDone={() => setOpen(false)} />}
      {rows.length === 0 ? <p className="m-0 text-sm text-muted">Nenhum ajuste registrado. O relatório do Mercado Livre não guarda quando você mudou meta ou orçamento: sem este registro não dá para saber o que funcionou.</p> : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {rows.map((a) => {
            const v = a.measure ? VERDICT[a.measure.verdict] : null
            return (
              <li key={a.id} className={`${CARD} flex flex-wrap items-start justify-between gap-3`}>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm text-ink"><strong>{a.campaign}</strong> · {a.kind_label}{a.to !== null && `: ${a.from === null ? '' : `${showSetting(a.kind, a.from)} → `}${showSetting(a.kind, a.to)}`} · {formatDate(a.effective_date)}</span>
                  {a.measure && <span className="text-sm text-muted">{a.measure.message}</span>}
                  {a.note && <span className="text-xs text-muted">{a.note}</span>}
                  {a.journal && <span className="text-xs text-muted">Registrado em Verba por marca; edite por lá.</span>}
                </div>
                <div className="flex items-center gap-2">
                  {v && <StatusPill tone={v.tone}>{v.label}</StatusPill>}
                  {!a.journal && <button type="button" className="secondary-button" aria-label={`Cancelar registro de ${a.campaign} em ${formatDate(a.effective_date)}`} disabled={remove.isPending} onClick={() => remove.mutate(a.id)}><Trash2 size={14} aria-hidden /></button>}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {remove.isError && <p role="alert" className="m-0 text-sm text-negative">{remove.error.message}</p>}
    </section>
  )
}

function Rules() {
  return (
    <details className={CARD}>
      <summary className="cursor-pointer text-sm font-semibold text-ink">Regras usadas e o que muda em relação ao curso</summary>
      <ul className="m-0 mt-3 flex flex-col gap-2 pl-5 text-sm leading-relaxed text-ink">
        <li><strong>Uma mudança por campanha, 14 dias de observação.</strong> Dentro da meta é entregar 90% dela ou mais, nos dois ciclos.</li>
        <li><strong>Orçamento sobe 25%</strong> só com 90% ou mais do limite usado e o ROAS na meta nos dois ciclos. Se quase nenhuma impressão se perde por orçamento, o app avisa que o ganho pode ser pequeno.</li>
        <li><strong>O ROAS objetivo nasce da margem.</strong> Equilíbrio = 1 ÷ margem antes dos Ads. Campanha nova começa de 12,5% a 25% acima dele (equilíbrio 4, alvo de 4,5 a 5). O app nunca sugere meta abaixo desse início nem da margem mínima digitada.</li>
        <li><strong>A meta desce de 10% a 20% por vez</strong>, conforme a distância até o realizado, em dois casos: 20% ou mais acima dela nos dois ciclos (libera alcance) ou abaixo nos dois ciclos, se a margem paga o retorno atual. Perto da meta, não mexe.</li>
        <li><strong>Limite cheio e ROAS abaixo da meta não baixa a meta.</strong> Com o dinheiro todo gasto, lance maior só encarece o clique. Se a margem paga com 20% de folga, o ajuste é no orçamento; sem custo cadastrado, o app espera.</li>
        <li><strong>Conter é sempre pelo orçamento; a meta não sobe.</strong> Meta mais alta não faz a campanha se esforçar, só restringe o alcance. O novo limite é 20% menor que o gasto real, não que o limite antigo, e para no valor que ainda compra 10 pedidos por ciclo.</li>
        <li><strong>O sintoma compara a campanha com ela mesma.</strong> Conversão pede revisão do anúncio; clique mais caro costuma ser disputa, não defeito do anúncio; menos cliques por impressão pede foto, título e preço.</li>
        <li><strong>Pausar e reativar recomeça a contagem de 14 dias</strong>, como qualquer ajuste. Registre a reativação para o app esperar.</li>
        <li><strong>Menos de 10 pedidos no ciclo não gera ajuste.</strong> Poucos cliques com ACOS alto é falta de dado, não prova de conversão ruim: na sua conta, anúncios assim renderam a média da marca no mês seguinte. Cliques sem venda só viram diagnóstico quando a conversão média da conta esperaria 3 pedidos ou mais.</li>
        <li><strong>Só metade do gasto da conta muda por ciclo.</strong> O resto serve de comparação para separar o efeito do ajuste de Natal, janeiro ou promoção.</li>
        <li>A receita do relatório entra no dia da venda, não no do clique: os primeiros dias depois do ajuste ainda trazem vendas de cliques anteriores. Por isso o ciclo é de 14 dias, não de 7.</li>
        <li><strong>Resultado inconclusivo é comum.</strong> Com 30 pedidos por ciclo, só uma mudança de receita perto de 60% se separa do acaso; com 130, perto de 25%. Se der inconclusivo, espere mais um ciclo em vez de mexer de novo.</li>
        <li>As recomendações são hipóteses. Nada é enviado ao Mercado Livre.</li>
      </ul>
    </details>
  )
}

function Content({ data, onNavigate }: { data: Plan; onNavigate?: (view: string) => void }) {
  const now = data.campaigns.filter((c) => c.group === 'ajustar' && c.wave === 1)
  const next = data.campaigns.filter((c) => c.group === 'ajustar' && c.wave !== 1)
  const tiles = [
    { label: 'Ajustar agora', value: String(data.totals.now), foot: data.totals.next > 0 ? `mais ${data.totals.next} no ciclo seguinte` : 'uma mudança por campanha' },
    { label: 'Em observação', value: String(data.totals.watching), foot: 'não mexer até completar 14 dias' },
    { label: 'Gasto por dia', value: formatMoney(data.totals.spend_day), foot: `${pct(data.totals.use_pct)} dos ${formatMoney(data.totals.budget_day)} de limite` },
    { label: 'Próxima revisão', value: formatDate(data.next_review), foot: 'importe Campanhas até esta data' },
  ]
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="m-0 text-2xl leading-tight font-bold text-ink">{data.headline}</h2>
        {data.findings.map((f) => <p key={f} className="m-0 max-w-4xl text-sm leading-relaxed text-muted">{f}</p>)}
      </section>
      <section className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3" aria-label="Resumo do ciclo">
        {tiles.map((t) => (
          <article key={t.label} className={CARD}>
            <span className="text-xs text-muted">{t.label}</span>
            <strong className="block text-xl font-bold text-ink tabular-nums">{t.value}</strong>
            <small className="text-xs text-muted">{t.foot}</small>
          </article>
        ))}
      </section>
      {!data.has_margin && (
        <Callout tone="warning" title="O plano ainda não sabe a sua margem">
          Sem o custo dos produtos não existe ponto de equilíbrio. Cada recomendação diz de quanta margem precisa para valer.{' '}
          {onNavigate && <button type="button" className="link-button" onClick={() => onNavigate('costs')}>Informar custos</button>}
        </Callout>
      )}
      {data.season && Math.abs(Number(data.season.change_pct)) >= 10 && (
        <Callout tone="info" title={`No ano passado, a venda por dia mudou ${signed(data.season.change_pct)} nas duas semanas seguintes`}>
          O resultado do próximo ciclo vai carregar esse movimento. Por isso o app compara com as campanhas que você não mexeu.
        </Callout>
      )}
      {data.dates.text && <Callout tone="info" title="Há data comercial misturada na comparação">{data.dates.text}</Callout>}
      {data.roas_goal && <RoasGoalPanel goal={data.roas_goal} campaigns={data.campaigns} cycle={data.cycles.current} />}
      {now.length > 0 && (
        <section className="flex flex-col gap-3" aria-labelledby="plan-now">
          <h3 id="plan-now" className="m-0 text-lg font-bold text-ink">Ajustes deste ciclo</h3>
          {now.map((i) => <AdjustCard key={i.campaign} item={i} plan={data} />)}
        </section>
      )}
      {data.account_why && <AccountWhy why={data.account_why} events={data.events ?? []} />}
      <Limits campaigns={data.campaigns} />
      {next.length > 0 && (
        <details className="flex flex-col gap-3">
          <summary className="cursor-pointer text-lg font-bold text-ink">Deixar para o ciclo seguinte ({next.length})</summary>
          <p className="mt-1 mb-3 text-sm text-muted">Mexer em tudo ao mesmo tempo tira a comparação: não daria para saber qual ajuste funcionou.</p>
          <div className="flex flex-col gap-3">{next.map((i) => <AdjustCard key={i.campaign} item={i} plan={data} />)}</div>
        </details>
      )}
      <Others campaigns={data.campaigns.filter((c) => c.group !== 'ajustar')} />
      {data.loose_limits.length > 0 && (
        <section className={`${CARD} flex flex-col gap-2`} aria-labelledby="plan-loose">
          <h3 id="plan-loose" className="m-0 text-base font-bold text-ink">Limites que não protegem</h3>
          <p className="m-0 text-sm text-muted">Baixar estes limites não corta venda, porque eles não são atingidos. Evita que um salto de gasto passe despercebido quando a meta cair.</p>
          <ul className="m-0 flex flex-col gap-1 pl-5 text-sm text-ink">
            {data.loose_limits.map((l) => <li key={l.campaign}><strong>{l.campaign}</strong>: gasta {formatMoney(l.spend_day)} por dia com limite de {formatMoney(l.budget)}; {formatMoney(l.suggested)} bastam.</li>)}
          </ul>
        </section>
      )}
      <History rows={data.adjustments} campaigns={data.campaigns} />
      <Rules />
      <SourceNote>
        {data.source} · ciclo de {formatDate(data.cycles.current.from)} a {formatDate(data.cycles.current.to)} contra {formatDate(data.cycles.previous.from)} a {formatDate(data.cycles.previous.to)} · calculado em {formatDateTime(data.calculated_at)}
      </SourceNote>
    </>
  )
}

function PlanTab({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const query = useQuery({ queryKey: ['ads-adjustments'], queryFn: () => api<AdjustmentPlan>('/api/v1/management/ads-adjustments'), placeholderData: keepPreviousData })
  return (
    <div className="content flex flex-col gap-6">
      <QueryBoundary query={query} lines={8}>
        {(data) => (data.status === 'ok' ? <Content data={data} onNavigate={onNavigate} /> : (
          <>
            <EmptyState title="Ainda não dá para montar o plano" description={data.reason}
              action={onNavigate && <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
            {data.adjustments.length > 0 && <History rows={data.adjustments} campaigns={[]} />}
          </>
        ))}
      </QueryBoundary>
    </div>
  )
}

export function AdjustmentPlanView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [tab, setTab] = useState<'plano' | 'diagnostico'>('plano')
  return (
    <>
      <div className="content flex pb-0">
        <SegmentedControl ariaLabel="Plano ou diagnóstico" value={tab} onChange={setTab} options={[{ value: 'plano', label: 'O que ajustar' }, { value: 'diagnostico', label: 'Diagnóstico do período' }]} />
      </div>
      {tab === 'plano' ? <PlanTab onNavigate={onNavigate} /> : <CampaignDiagnosisView onNavigate={onNavigate} />}
    </>
  )
}
