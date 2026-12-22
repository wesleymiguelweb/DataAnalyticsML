import type { ReactNode } from 'react'
import { Chart } from '../../design-system/Chart'
import { ArrowRight, CircleAlert, TrendingDown, TrendingUp } from 'lucide-react'
import { Callout, EmptyState, Skeleton, StatusPill, type Tone } from '../../design-system/primitives'
import { GridBackdrop } from '../../design-system/GridBackdrop'
import { Reveal } from '../../design-system/Reveal'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { decimalSign, formatDate, formatDecimal, formatMoney, formatPercent } from '../../lib/format'
import { setPeriod } from '../../lib/period'
import { BUDGET_STATUS } from './budgetStatus'
import { MlBreakdownCards, MlMonthlyReconciliationTable } from '../../design-system/MlBreakdownCards'
import { PeriodStory } from './PeriodStory'
import { salesIncomplete, useManagementSummary, type Kpi, type Mover } from './summary'

import { C, dvpPalette, formatRichTooltip } from '../../lib/chartTheme'
function Change({ kpi, inverse = false }: { kpi: Kpi; inverse?: boolean }) {
  const pp = kpi.unit === 'percent'
  const raw = pp ? kpi.change_pp : kpi.change_pct
  if (raw == null) return <span className="mv-change mv-change--none">sem comparação</span>
  const sign = decimalSign(raw)
  const good = sign === 0 ? null : (sign === 1) !== inverse
  const text = pp
    ? `${sign === 1 ? '+' : ''}${formatDecimal(raw, 1)} p.p.`
    : `${sign === 1 ? '+' : ''}${formatDecimal(raw, 1)}%${kpi.basis === 'media_diaria' ? ' por dia' : ''}`
  return (
    <span className={`mv-change ${good == null ? '' : good ? 'mv-change--good' : 'mv-change--bad'}`}>
      {sign === 1 ? <TrendingUp size={13} aria-hidden="true" /> : sign === -1 ? <TrendingDown size={13} aria-hidden="true" /> : null}
      {text}
    </span>
  )
}

function KpiTile({ label, kpi, kind, inverse, hint, partial, delay = 0 }: { label: string; kpi: Kpi | undefined; kind: 'money' | 'count' | 'percent'; inverse?: boolean; hint?: string; partial?: boolean; delay?: number }) {
  if (!kpi) return null
  const value = kind === 'money'
    ? formatMoney(kpi.current, 'BRL', '—')
    : kind === 'percent'
      ? formatPercent(kpi.current, { decimals: 1, unavailable: '—' })
      : formatDecimal(kpi.current, 0) ?? '—'
  const previous = kind === 'money'
    ? formatMoney(kpi.previous, 'BRL', '—')
    : kind === 'percent'
      ? formatPercent(kpi.previous, { decimals: 1, unavailable: '—' })
      : formatDecimal(kpi.previous, 0) ?? '—'
  return (
    <Reveal delay={delay} className="h-full">
      <article className="mv-tile h-full" title={kpi.basis === 'media_diaria'
        ? `${hint ? `${hint} ` : ''}Período anterior incompleto na base: variação pela média por dia coberto.`
        : hint}>
        <span className="mv-tile__label">{label}{partial && <> <StatusPill tone="warning" title="As vendas importadas não cobrem o período: o valor é de um recorte.">Parcial</StatusPill></>}</span>
        <strong className="mv-tile__value">{value}</strong>
        <span className="mv-tile__foot"><Change kpi={kpi} inverse={inverse} /> <span className="mv-tile__prev">antes {previous}</span></span>
      </article>
    </Reveal>
  )
}

/**
 * Etapa da leitura. O Resumo segue a mesma ordem da análise — o que aconteceu, o que fazer, a prova,
 * o que falta — e o rótulo diz em que ponto o leitor está. Só apresentação: nenhum número aqui.
 */
function Step({ index, title, hint, children }: { index: number; title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mv-step" aria-label={`${index}. ${title}`}>
      <div className="mv-step__head">
        <span className="mv-step__index" aria-hidden="true">{index}</span>
        <div>
          <h3 className="mv-step__title">{title}</h3>
          {hint && <p className="mv-step__hint">{hint}</p>}
        </div>
      </div>
      {children}
    </section>
  )
}

function MoverTable({ title, rows, tone }: { title: string; rows: Mover[]; tone: 'good' | 'bad' }) {
  return (
    <div className="mv-card">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="mv-muted">Nenhum anúncio neste grupo.</p> : (
        <div className="table-wrap">
          <table className="mv-table">
            <thead><tr><th>Anúncio</th><th className="num">Agora</th><th className="num">Antes</th><th className="num">Variação</th></tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.listing_id}>
                  <td><span className="mv-title" title={row.title ?? undefined}>{row.title ?? row.listing_id}</span><small>{row.listing_id}</small></td>
                  <td className="num">{formatMoney(row.current, 'BRL', '—')}</td>
                  <td className="num">{formatMoney(row.previous, 'BRL', '—')}</td>
                  <td className={`num ${tone === 'good' ? 'mv-pos' : 'mv-neg'}`}>{formatMoney(row.change_abs, 'BRL', '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

/** Uma tela para decidir: ritmo, Ads e verba, produtos que mexeram e o que falta preencher. */
export function ManagementView({ onNavigate }: { onNavigate: (view: string) => void }) {
  const query = useManagementSummary()
  const data = query.data

  if (query.isLoading) return <div className="content"><Skeleton lines={8} /></div>
  if (query.isError) {
    return (
      <div className="content flex flex-col gap-3">
        <header>
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Visão geral</span>
          <h1 className="m-0 mt-1 text-2xl font-bold text-ink">Resumo</h1>
        </header>
        <Callout tone="negative" alert title="Não foi possível montar o resumo">{(query.error as Error).message}</Callout>
      </div>
    )
  }
  if (!data || data.status === 'empty') {
    return (
      <div className="content flex flex-col gap-3">
        <header>
          <span className="text-xs font-bold tracking-wider text-brand-ink uppercase">Visão geral</span>
          <h1 className="m-0 mt-1 text-2xl font-bold text-ink">Resumo</h1>
        </header>
        <PeriodStory onNavigate={onNavigate} />
        <EmptyState
          title="Nenhuma venda publicada"
          description={data?.message ?? 'Importe o relatório de vendas do Mercado Livre para começar.'}
          action={<button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilhas</button>}
        />
      </div>
    )
  }

  const k = data.kpis
  const partial = salesIncomplete(data.sales_scope?.current)
  const budgetStatus = BUDGET_STATUS[data.budget.totals.status] ?? { label: data.budget.totals.status, tone: 'neutral' as Tone }
  const weeks = data.weeks

  return (
    <div className="content mv">
      <header className="mv-head relative overflow-hidden">
        <GridBackdrop />
        <div className="relative z-10">
          <h2>Resumo de {data.period.label}</h2>
          <p>
            Comparado a {data.previous_period.label}.
            {data.period_source === 'mes_da_ultima_venda' && ' Sem período escolhido no topo: mostrando o mês da última venda.'}
          </p>
        </div>
      </header>

      <PeriodStory onNavigate={onNavigate} />

      {partial && data.sales_scope && (
        <Callout tone="warning" title={data.sales_scope.current.reference_failed
          ? 'Vendas incompletas: a planilha de vendas é um recorte do que o Mercado Livre registra'
          : `Vendas incompletas: ${data.sales_scope.current.days_covered} de ${data.sales_scope.current.days} dias nos arquivos`}>
          {data.sales_scope.current.reasons.join(' ')} Os valores de vendas abaixo são de um recorte; comparação, TACOS e sobra após Ads
          ficam indisponíveis.{' '}
          <button type="button" className="link-button" onClick={() => onNavigate('import')}>Importar as vendas do período inteiro</button>
        </Callout>
      )}

      <Step index={1} title="O que aconteceu" hint={`Números de ${data.period.label} comparados a ${data.previous_period.label}.`}>
      <section className="mv-tiles" aria-label="Vendas do período">
        <KpiTile delay={0} label="Vendas brutas (ML)" kpi={k.faturamento_bruto} kind="money" partial={partial} hint="Soma bruta no padrão do Mercado Livre (inclui canceladas e devolvidas)." />
        <KpiTile delay={60} label={MEDIDAS.pedidos.nome} kpi={k.pedidos} kind="count" partial={partial} hint={MEDIDAS.pedidos.descricao} />
        <KpiTile delay={120} label={MEDIDAS.ticket_pedido.nome} kpi={k.ticket_medio} kind="money" partial={partial} hint={MEDIDAS.ticket_pedido.descricao} />
        <KpiTile delay={180} label="Cancelado/devolvido" kpi={k.cancelamento_pct} kind="percent" inverse partial={partial} hint="Pedidos cancelados ou devolvidos ÷ total de pedidos na planilha." />
        <KpiTile delay={240} label="Repasse do ML" kpi={k.repasse_pct} kind="percent" partial={partial} hint="Total que o Mercado Livre informa repassar ÷ vendas líquidas (depois de tarifa, frete, cancelamentos e bônus)." />
      </section>

      <MlBreakdownCards breakdown={data.ml_breakdown} />
      <MlMonthlyReconciliationTable rows={data.monthly_breakdown} />

      <section className="mv-tiles mv-tiles--ads" aria-label="Ads e margem">
        <Reveal delay={0} className="h-full">
        <article className="mv-tile h-full">
          <span className="mv-tile__label">Gasto em Ads</span>
          <strong className="mv-tile__value">{formatMoney(data.ads.spend, 'BRL', '—')}</strong>
          <span className="mv-tile__foot">ACOS {formatPercent(data.ads.acos, { unavailable: '—' })}</span>
        </article>
        </Reveal>
        <Reveal delay={60} className="h-full">
        <article className="mv-tile h-full" title="Gasto em Ads ÷ faturamento bruto, nos mesmos dias.">
          <span className="mv-tile__label">TACOS</span>
          <strong className="mv-tile__value">{formatPercent(data.ads.tacos, { decimals: 1, unavailable: '—' })}</strong>
          <span className="mv-tile__foot">gasto ÷ faturamento</span>
        </article>
        </Reveal>
        <Reveal delay={120} className="h-full">
        <article className="mv-tile h-full" title={data.margin.note}>
          <span className="mv-tile__label">Sobra após Ads</span>
          <strong className="mv-tile__value">{formatMoney(data.margin.left_after_ads_before_cost, 'BRL', '—')}</strong>
          <span className="mv-tile__foot">{formatPercent(data.margin.left_after_ads_before_cost_pct, { unavailable: '—' })} do bruto · antes do custo e imposto</span>
        </article>
        </Reveal>
        <Reveal delay={180} className="h-full">
        {/* Botão de verdade em vez de `article` com `role="button"`: o teclado ganha Espaço além de
            Enter (o papel de botão exige os dois) e o foco é o nativo, sem `tabIndex` manual. */}
        <button type="button" className="mv-tile mv-tile--link h-full" onClick={() => onNavigate('ads-budget')}>
          <span className="mv-tile__label">Verba de Ads de {data.budget.month.slice(5, 7)}/{data.budget.month.slice(0, 4)}</span>
          <strong className="mv-tile__value">{formatMoney(data.budget.totals.budget, 'BRL', 'Sem limite')}</strong>
          <span className="mv-tile__foot">
            <StatusPill tone={budgetStatus.tone}>{budgetStatus.label}</StatusPill>
            {data.budget.totals.pct_used && <> {formatPercent(data.budget.totals.pct_used, { decimals: 0 })} usado</>}
          </span>
        </button>
        </Reveal>
      </section>
      </Step>

      {!data.ads.aligned && data.ads.excluded_periods.length > 0 && (
        <Callout tone="info" title="Ads fora deste período">
          O relatório de Ads de {formatDate(data.ads.excluded_periods[0].from)} a {formatDate(data.ads.excluded_periods[0].to)} não cabe inteiro neste período, então gasto e TACOS ficam vazios.{' '}
          <button type="button" className="link-button" onClick={() => setPeriod({ from: data.ads.excluded_periods[0].from, to: data.ads.excluded_periods[0].to, label: 'Período dos Ads' })}>
            Usar o período dos Ads
          </button>
        </Callout>
      )}

      <Step index={2} title="O que fazer agora"
        hint="Ordenado pelo valor em jogo. Cada item abre a tela onde a decisão acontece.">
        <section className="mv-card" aria-labelledby="mv-actions">
          <h3 id="mv-actions">O que olhar primeiro</h3>
          {data.actions.length === 0 ? <p className="mv-muted">Nada fora do normal pelos critérios atuais.</p> : (
            <ul className="mv-list">
              {data.actions.map((action) => (
                <li key={action.id}>
                  <span className="mv-area">{action.area}</span>
                  <div><strong>{action.title}</strong><p>{action.detail}</p></div>
                  <button type="button" className="secondary-button" onClick={() => onNavigate(action.view)}>Abrir <ArrowRight size={13} /></button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </Step>

      <Step index={3} title="A prova nos dados"
        hint="O que sustenta as decisões acima: ritmo do período, quem subiu, quem caiu e onde o gasto não virou venda.">
      {weeks.length > 1 && (
        <section className="mv-card">
          <h3>Ritmo semanal (faturamento bruto)</h3>
          <p className="mv-muted">Últimas 8 semanas até {formatDate(data.period.to)}. Semana parcial aparece mais clara e com os dias contados.</p>
          <Chart label="Vendas brutas da planilha por semana nas últimas 8 semanas"
            style={{ height: 230 }}
            option={{
              grid: { left: 70, right: 12, top: 24, bottom: 36 },
              tooltip: {
                trigger: 'axis',
                formatter: (params: Array<{ dataIndex: number }>) => {
                  const week = weeks[params[0].dataIndex]
                  if (!week) return ''
                  const pal = dvpPalette()
                  return formatRichTooltip({
                    title: `Semana de ${formatDate(week.week_start)}`,
                    subtitle: week.partial ? `Semana parcial (${week.days} dias)` : 'Semana completa',
                    rows: [
                      { label: 'Faturamento bruto', value: formatMoney(week.faturamento_bruto), dotColor: pal.revenue, tone: 'info' },
                      { label: 'Pedidos', value: formatDecimal(week.pedidos, 0) ?? '—' },
                    ],
                  })
                },
              },
              xAxis: {
                type: 'category',
                data: weeks.map((week) => `${formatDate(week.week_start).slice(0, 5)}${week.partial ? ` (${week.days}d)` : ''}`),
                axisLabel: { color: C.n500, fontSize: 12 },
                axisLine: { lineStyle: { color: C.n300 } },
              },
              yAxis: {
                type: 'value',
                splitLine: { lineStyle: { color: C.n100 } },
                axisLabel: { color: C.n500, fontSize: 12, formatter: (value: number) => `R$ ${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 0 }).format(value)}` },
              },
              series: [{
                type: 'bar',
                barMaxWidth: 40,
                // Valores só para desenhar; os números exibidos vêm do texto decimal da API.
                data: weeks.map((week) => ({
                  value: week.faturamento_bruto == null ? null : Number(week.faturamento_bruto),
                  itemStyle: { color: week.partial ? C.blueSoft : dvpPalette().revenue, borderRadius: [4, 4, 0, 0] },
                })),
              }],
            }}
          />
        </section>
      )}

      <div className="mv-grid">
        <MoverTable title="Anúncios que mais cresceram" rows={data.products.gains} tone="good" />
        <MoverTable title="Anúncios que mais caíram" rows={data.products.drops} tone="bad" />
      </div>

      {data.spend_without_sales_status === 'unavailable' && (
        <section className="mv-card" aria-labelledby="mv-without-sales">
          <h3 id="mv-without-sales">Gasto de Ads sem venda nenhuma</h3>
          <p className="mv-muted">
            Indisponível neste período. {data.spend_without_sales_reason ?? 'Sem Ads e vendas do mesmo período para comparar.'}
          </p>
        </section>
      )}
      {data.spend_without_sales_status !== 'unavailable' && data.spend_without_sales.length > 0 && (
        <section className="mv-card">
          <h3>Gasto de Ads sem venda nenhuma</h3>
          <p className="mv-muted">
            {formatMoney(data.spend_without_sales_total)} em {data.spend_without_sales_count} anúncios sem venda própria e sem receita atribuída.{' '}
            {data.spend_without_sales_min_clicks
              ? <>Só {data.spend_without_sales_judged_count} deles ({formatMoney(data.spend_without_sales_judged_total)}) tiveram {data.spend_without_sales_min_clicks}+ cliques — o bastante para esperar 2 vendas com a conversão da conta. Com menos cliques, zero venda é o resultado normal e não justifica pausar.</>
              : 'Sem cliques e vendas por Ads suficientes para medir a conversão da conta.'}
          </p>
          <div className="table-wrap">
            <table className="mv-table">
              <thead><tr><th>Anúncio</th><th className="num">Cliques</th><th className="num">Gasto</th><th>Amostra</th></tr></thead>
              <tbody>
                {data.spend_without_sales.map((row) => (
                  <tr key={row.listing_id}>
                    <td><span className="mv-title" title={row.title ?? undefined}>{row.title ?? row.listing_id}</span><small>{row.listing_id}</small></td>
                    <td className="num">{row.clicks ?? '—'}</td>
                    <td className="num">{formatMoney(row.spend)}</td>
                    <td>{row.enough_clicks ? 'suficiente' : 'poucos cliques'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" className="link-button" onClick={() => onNavigate('ads-listings')}>Ver a análise anúncio por anúncio, com a evidência de cada um</button>
        </section>
      )}
      </Step>

      <Step index={4} title="O que falta preencher"
        hint="Manutenção da base: sem estes dados, parte dos números acima fica indisponível em vez de errada.">
        <section className="mv-card" aria-labelledby="mv-gaps">
          <h3 id="mv-gaps">Falta preencher</h3>
          {data.data_gaps.length === 0 ? <p className="mv-muted">Os dados do período estão completos.</p> : (
            <ul className="mv-list">
              {data.data_gaps.map((gap) => (
                <li key={gap.id}>
                  <CircleAlert size={16} className="mv-gap-icon" aria-hidden="true" />
                  <div><strong>{gap.title}</strong><p>{gap.detail} Sem isso: {gap.blocks.toLowerCase()}</p></div>
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => gap.suggested_period
                      ? setPeriod({ from: gap.suggested_period.from, to: gap.suggested_period.to, label: 'Período dos Ads' })
                      : onNavigate(gap.view)}
                  >
                    {gap.action}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </Step>
    </div>
  )
}
