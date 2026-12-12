import type { ReactNode } from 'react'
import ReactECharts from 'echarts-for-react'
import type { EChartsOption } from 'echarts'
import { Button } from '../../design-system/Button'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, MetricCard, StatusPill, type Tone } from '../../design-system/primitives'
import { MEDIDAS } from '../../../frontend/contracts/glossary'
import { decimalRatioPercent, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { cutOf, isCutId, type CutId } from './cuts'
import { factorsOption, paretoOption, profilesOption, termsOption } from './charts'
import { SIGNAL_LABEL, type Panel, type Signal } from './schema'

type Campaign = Panel['campaigns'][number]
type Verdict = Panel['verdicts'][number]
type Group = NonNullable<Panel['profiles']['groups']>[number]
type Term = Panel['terms']['items'][number]

const SIGNAL_TONE: Record<Signal, Tone> = { acima: 'positive', abaixo: 'negative', indistinguivel: 'neutral', indisponivel: 'neutral' }
const COVERAGE_TONE: Record<string, { tone: Tone; label: string }> = {
  disponivel: { tone: 'positive', label: 'Disponível' },
  parcial: { tone: 'warning', label: 'Parcial' },
  indisponivel: { tone: 'neutral', label: 'Indisponível' },
}

const num = (value: number | null | undefined, places = 2) => (value == null ? '—' : value.toFixed(places).replace('.', ','))
const range = (interval: [number, number] | null, places = 2, suffix = '') =>
  (interval ? `${num(interval[0], places)}${suffix} a ${num(interval[1], places)}${suffix}` : '—')
const signed = (value: number, places = 1) => `${value >= 0 ? '+' : '−'}${num(Math.abs(value), places)}%`

/** Gráfico com descrição para leitor de tela e sem nada calculado aqui: a opção já vem pronta de `charts.ts`. */
function Chart({ option, height, label }: { option: EChartsOption; height: number; label: string }) {
  return (
    <div role="img" aria-label={label}>
      <ReactECharts option={option} style={{ height }} notMerge lazyUpdate />
    </div>
  )
}

export function Section({ id, step, title, question, aside, children }: {
  id: string
  step: string
  title: string
  question: string
  aside?: ReactNode
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-4 flex-col gap-4 rounded-lg border border-line bg-surface p-5 shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-3xl">
          <span className="text-xs font-semibold tracking-wide text-faint uppercase">{step}</span>
          <h3 id={`${id}-title`} className="m-0 mt-1 text-lg font-bold text-ink">{title}</h3>
          <p className="m-0 mt-1 text-sm text-muted">{question}</p>
        </div>
        {aside}
      </header>
      {children}
    </section>
  )
}

// ------------------------------------------------------------------------------------------------ resumo e achados

export function Kpis({ panel }: { panel: Panel }) {
  const t = panel.totals
  return (
    <section aria-label="Resumo do período" className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-3">
      <MetricCard
        label={MEDIDAS.gasto_ads.nome} about={MEDIDAS.gasto_ads.descricao} value={formatMoney(t.spend)}
        hint={`${formatInteger(t.ads)} anúncios em ${formatInteger(t.campaigns)} campanhas`}
      />
      <MetricCard label={MEDIDAS.receita_ads.nome} about={MEDIDAS.receita_ads.descricao} value={formatMoney(t.revenue)} hint="atribuída pelo Mercado Ads, não é lucro" />
      <MetricCard label={MEDIDAS.roas.nome} about={MEDIDAS.roas.descricao} value={formatMultiple(t.roas)} hint="receita de Ads ÷ gasto em Ads" />
      <MetricCard label={MEDIDAS.acos.nome} about={MEDIDAS.acos.descricao} value={formatPercent(t.acos_percent, { decimals: 2 })} hint="gasto em Ads ÷ receita de Ads" />
      <MetricCard label={MEDIDAS.cpc.nome} about={MEDIDAS.cpc.descricao} value={formatMoney(t.cpc)} hint={`${formatInteger(t.clicks)} cliques`} />
      <MetricCard
        label={MEDIDAS.conversao_clique.nome} about={MEDIDAS.conversao_clique.descricao}
        value={t.orders_known ? formatPercent(t.cvr_percent, { decimals: 2 }) : '—'}
        hint={t.orders_known ? `${formatInteger(t.orders)} pedidos ÷ cliques` : 'o relatório não traz os pedidos'}
      />
      <MetricCard
        label={MEDIDAS.ticket_ads.nome} about={MEDIDAS.ticket_ads.descricao}
        value={t.orders_known ? formatMoney(t.ticket) : '—'} hint="receita de Ads ÷ pedidos"
      />
      <MetricCard label={MEDIDAS.ctr.nome} about={MEDIDAS.ctr.descricao} value={formatPercent(t.ctr_percent, { decimals: 2 })} hint={`${formatInteger(t.impressions)} impressões`} />
    </section>
  )
}

/**
 * Os totais deste relatório contra os do relatório de campanha do mesmo período. Sem isso, quem comparar a tela com o
 * painel do Mercado Ads estranha o número: o relatório por anúncio pode não trazer tudo que a campanha gastou.
 */
export function ReconciliationNote({ panel, onNavigate }: { panel: Panel; onNavigate?: (view: string) => void }) {
  const check = panel.reconciliation
  if (check.status === 'confere') {
    return (
      <p className="m-0 flex flex-wrap items-center gap-2 text-xs text-muted" role="status">
        <StatusPill tone="positive">Confere</StatusPill> {check.message}
      </p>
    )
  }
  if (check.status === 'sem_base') {
    return (
      <Callout tone="info" title="Totais ainda não conferidos">
        <p className="m-0 text-sm text-text">{check.message}</p>
        {onNavigate && <div className="mt-2"><Button size="sm" onClick={() => onNavigate('import')}>Importar planilhas</Button></div>}
      </Callout>
    )
  }
  const lines: Array<[string, NonNullable<typeof check.spend>]> = []
  if (check.spend) lines.push([MEDIDAS.gasto_ads.nome, check.spend])
  if (check.revenue) lines.push([MEDIDAS.receita_ads.nome, check.revenue])
  return (
    <Callout tone="warning" title="Os totais não batem com o relatório de campanha">
      <p className="m-0 text-sm text-text">{check.message}</p>
      <dl className="m-0 mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
        {lines.map(([label, v]) => (
          <div key={label} className="rounded-md bg-surface px-3 py-2">
            <dt className="text-xs text-muted">{label}</dt>
            <dd className="m-0 text-sm text-ink">
              <strong>{formatMoney(v.ads)}</strong> neste relatório · {formatMoney(v.campaigns)} no de campanha
              <span className="text-muted"> (<span className="whitespace-nowrap">{v.gap_pct == null ? '—' : formatPercent(v.gap_pct, { signed: true })}</span>, <span className="whitespace-nowrap">{formatMoney(v.gap)}</span>)</span>
            </dd>
          </div>
        ))}
      </dl>
      {((check.largest_gaps?.length ?? 0) > 0 || (check.campaigns_only_in_ads?.length ?? 0) > 0 || (check.campaigns_only_in_campaign_report?.length ?? 0) > 0) && (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-semibold text-ink">Ver onde está a diferença</summary>
          <ul className="m-0 mt-2 flex list-disc flex-col gap-1 pl-5 text-sm text-text">
            {check.largest_gaps?.map((gap) => (
              <li key={gap.campaign}>
                <strong>{gap.campaign}</strong>: gasto {formatMoney(gap.spend_gap)} e receita {formatMoney(gap.revenue_gap)}
                {gap.revenue_gap_pct != null && ` (${formatPercent(gap.revenue_gap_pct, { signed: true })} da receita da campanha)`}
              </li>
            ))}
            {(check.campaigns_only_in_ads?.length ?? 0) > 0 && <li>Só neste relatório: {check.campaigns_only_in_ads?.join(', ')}</li>}
            {(check.campaigns_only_in_campaign_report?.length ?? 0) > 0 && <li>Só no relatório de campanha: {check.campaigns_only_in_campaign_report?.join(', ')}</li>}
          </ul>
        </details>
      )}
    </Callout>
  )
}

/** Os achados do período em ordem de leitura. Cada um leva ao recorte da tabela ou à seção que o explica. */
export function StorySection({ panel, onOpenCut, onGoTo }: {
  panel: Panel
  onOpenCut: (cut: CutId) => void
  onGoTo: (section: string) => void
}) {
  if (panel.story.length === 0) return null
  return (
    <section aria-label="O que olhar primeiro" className="flex flex-col gap-3">
      <h3 className="m-0 text-lg font-bold text-ink">O que olhar primeiro</h3>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {panel.story.map((item) => {
          const cut = isCutId(item.cut) ? item.cut : null
          const cases = cut ? cutOf(cut, panel).count(panel) : 0
          return (
            <Callout key={item.id} tone={item.tone} title={item.title}>
              <p className="m-0 text-sm text-text">{item.text}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {cut && (
                  <Button size="sm" onClick={() => onOpenCut(cut)}>
                    {cases === 1 ? 'Ver o anúncio' : `Ver os ${formatInteger(cases)} anúncios`}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => onGoTo(item.section)}>Ver a explicação</Button>
              </div>
            </Callout>
          )
        })}
      </div>
    </section>
  )
}

// ------------------------------------------------------------------------------------------------ descritiva

export function ConcentrationSection({ panel }: { panel: Panel }) {
  const c = panel.concentration
  return (
    <Section
      id="concentracao" step="1 · O que aconteceu" title="Quem sustenta a receita"
      question="Quanto da receita e do gasto está nos primeiros anúncios, do que mais fatura para o que menos fatura."
    >
      {c.status !== 'ok' || !c.curve ? (
        <EmptyState title="Concentração indisponível" description={c.reason ?? 'Sem receita atribuída para medir a concentração.'} />
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Chart
            option={paretoOption(c.curve)} height={290}
            label={`Curva de concentração: ${c.ads_for_80_percent_revenue} anúncios fazem 80% da receita de Ads`}
          />
          <dl className="m-0 flex flex-col gap-2">
            <div className="rounded-md bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted">Anúncios que fazem 80% da receita</dt>
              <dd className="m-0 text-lg font-bold text-ink">
                {formatInteger(c.ads_for_80_percent_revenue)} <span className="text-sm font-normal text-muted">({formatPercent(c.ads_for_80_percent_revenue_share_pct)} dos {formatInteger(c.ads)})</span>
              </dd>
            </div>
            <div className="rounded-md bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted">Os 10 maiores</dt>
              <dd className="m-0 text-lg font-bold text-ink">
                {formatPercent(c.top10_revenue_share_pct)} <span className="text-sm font-normal text-muted">da receita e {formatPercent(c.top10_spend_share_pct)} do gasto</span>
              </dd>
            </div>
            <div className="rounded-md bg-surface-subtle px-3 py-2">
              <dt className="text-xs text-muted">Anúncios sem receita</dt>
              <dd className="m-0 text-lg font-bold text-ink">
                {formatInteger(c.ads_without_revenue)} <span className="text-sm font-normal text-muted">gastaram {formatMoney(c.spend_without_revenue)} ({formatPercent(c.spend_without_revenue_share_pct)} do gasto)</span>
              </dd>
            </div>
          </dl>
        </div>
      )}
    </Section>
  )
}

export function VerdictsSection({ panel, onOpenCut }: { panel: Panel; onOpenCut: (cut: CutId) => void }) {
  const columns: DataColumn<Verdict>[] = [
    {
      id: 'label', header: 'Leitura',
      cell: (v) => (
        <button
          type="button" onClick={() => onOpenCut(`verdict:${v.code}`)} title={`${v.meaning} Clique para listar os anúncios.`}
          className="cursor-pointer border-0 bg-transparent p-0 text-left font-sans text-sm font-semibold text-ink underline decoration-faint decoration-dotted underline-offset-2 hover:decoration-solid"
        >
          {v.label}
        </button>
      ),
    },
    { id: 'rows', header: 'Anúncios', align: 'right', cell: (v) => formatInteger(v.rows) },
    { id: 'running', header: 'No ar', align: 'right', cell: (v) => formatInteger(v.rows_still_running) },
    { id: 'spend', header: MEDIDAS.gasto_ads.nome, align: 'right', cell: (v) => formatMoney(v.spend) },
    {
      id: 'share', header: '% do gasto',
      cell: (v) => (
        <div className="flex min-w-36 items-center gap-2">
          <div className="h-2 flex-1 rounded-full bg-neutral-soft" aria-hidden="true">
            <div className="h-2 rounded-full bg-ink" style={{ width: `${v.spend_share_pct ? decimalRatioPercent(v.spend_share_pct, '100') : 0}%` }} />
          </div>
          <span className="w-14 text-right text-xs text-muted">{formatPercent(v.spend_share_pct)}</span>
        </div>
      ),
    },
  ]
  return (
    <Section
      id="leituras" step="1 · O que aconteceu" title="Como cada anúncio se comporta"
      question="Cada anúncio é comparado com os outros da própria campanha, sem ele mesmo. Clique numa leitura para listar os anúncios."
    >
      <DataTable
        rows={panel.verdicts} columns={columns} getRowId={(v) => v.code} pageSize={10} caption="Leituras dos anúncios"
        empty={{ title: 'Sem leituras', description: 'Nenhum anúncio para classificar.' }}
      />
    </Section>
  )
}

// ------------------------------------------------------------------------------------------------ diagnóstica e inferencial

export function CampaignsSection({ panel, onOpenCampaign }: { panel: Panel; onOpenCampaign: (campaign: string) => void }) {
  const columns: DataColumn<Campaign>[] = [
    { id: 'campaign', header: 'Campanha', sortValue: (c) => c.campaign, cell: (c) => <strong className="text-ink">{c.campaign}</strong> },
    {
      id: 'spend', header: MEDIDAS.gasto_ads.nome, align: 'right', sortValue: (c) => Number(c.spend),
      cell: (c) => (<span className="whitespace-nowrap">{formatMoney(c.spend)}<small className="block text-xs text-muted">{formatPercent(c.spend_share_pct)} do total</small></span>),
    },
    {
      id: 'revenue', header: MEDIDAS.receita_ads.nome, align: 'right', sortValue: (c) => Number(c.revenue),
      cell: (c) => <span className="whitespace-nowrap">{formatMoney(c.revenue)}</span>,
    },
    {
      id: 'roas', header: MEDIDAS.roas.nome, align: 'right', sortValue: (c) => (c.roas == null ? null : Number(c.roas)),
      cell: (c) => (<span className="whitespace-nowrap">{formatMultiple(c.roas)}<small className="block text-xs text-muted" title="Intervalo de 95% (bootstrap por anúncio)">{range(c.roas_ci, 1)}</small></span>),
    },
    {
      id: 'signal', header: 'Frente à conta', sortValue: (c) => c.roas_vs_account,
      cell: (c) => <StatusPill tone={SIGNAL_TONE[c.roas_vs_account]}>{SIGNAL_LABEL[c.roas_vs_account]}</StatusPill>,
    },
    {
      id: 'cvr', header: MEDIDAS.conversao_clique.nome, align: 'right', sortValue: (c) => (c.cvr_percent == null ? null : Number(c.cvr_percent)),
      cell: (c) => (<span className="whitespace-nowrap">{formatPercent(c.cvr_percent, { decimals: 2 })}<small className="block text-xs text-muted" title="Intervalo de 95% (Wilson)">{range(c.cvr_ci_percent, 2, '%')}</small></span>),
    },
    {
      id: 'driver', header: 'Maior efeito no ROAS',
      cell: (c) => (c.factors
        ? <span title={c.factors.text}>{c.factors.main_driver_label} <small className="text-xs text-muted">({signed(c.factors.effects_percent[c.factors.main_driver])})</small></span>
        : <span title="Sem pedidos no relatório, não dá para separar os efeitos">—</span>),
    },
    {
      id: 'ads', header: 'Anúncios',
      cell: (c) => <Button size="sm" aria-label={`Ver os anúncios da campanha ${c.campaign}`} onClick={() => onOpenCampaign(c.campaign)}>Ver {formatInteger(c.ads)}</Button>,
    },
  ]
  const hasFactors = panel.campaigns.some((c) => c.factors)
  return (
    <Section
      id="campanhas" step="2 · Por quê" title="Por que cada campanha rende o que rende"
      question="O ROAS é a conversão do clique × o ticket ÷ o custo por clique. A diferença contra a conta se divide exatamente nessas três peças."
    >
      <DataTable
        rows={panel.campaigns} columns={columns} getRowId={(c) => c.campaign} pageSize={10} caption="Campanhas do relatório de Ads"
        empty={{ title: 'Sem campanhas', description: 'O relatório não trouxe campanhas.' }}
      />
      {hasFactors && (
        <div className="flex flex-col gap-2">
          <h4 className="m-0 text-base font-bold text-ink">Efeito de cada peça no ROAS, contra a conta</h4>
          <Chart option={factorsOption(panel.campaigns)} height={Math.max(220, Math.min(12, panel.campaigns.filter((c) => c.factors).length) * 34 + 80)} label="Efeito da conversão do clique, do ticket de Ads e do custo por clique no ROAS de cada campanha" />
          <p className="m-0 text-xs text-muted">
            Os três efeitos se multiplicam: um efeito negativo numa peça pode ser compensado por outro positivo. É uma identidade matemática, não a causa:
            ela mostra onde olhar, não o que mudar. Intervalos de 95%: se incluem o ROAS da conta, ou a diferença é menor que 5%, a campanha não é dada como melhor nem pior.
          </p>
        </div>
      )}
    </Section>
  )
}

// ------------------------------------------------------------------------------------------------ exploratória e texto

export function ProfilesSection({ panel }: { panel: Panel }) {
  const p = panel.profiles
  const columns: DataColumn<Group>[] = [
    { id: 'label', header: 'Perfil', cell: (g) => <strong className="text-ink">{g.label}</strong> },
    { id: 'rows', header: 'Anúncios', align: 'right', sortValue: (g) => g.rows, cell: (g) => formatInteger(g.rows) },
    {
      id: 'spend', header: MEDIDAS.gasto_ads.nome, align: 'right', sortValue: (g) => Number(g.spend),
      cell: (g) => (<span className="whitespace-nowrap">{formatMoney(g.spend)}<small className="block text-xs text-muted">{formatPercent(g.spend_share_pct)} do total</small></span>),
    },
    { id: 'roas', header: MEDIDAS.roas.nome, align: 'right', sortValue: (g) => (g.roas == null ? null : Number(g.roas)), cell: (g) => <span className="whitespace-nowrap">{formatMultiple(g.roas)}</span> },
    { id: 'spend_median', header: 'Gasto mediano', align: 'right', cell: (g) => <span className="whitespace-nowrap">{formatMoney(g.median_spend)}</span> },
    { id: 'cpc', header: `${MEDIDAS.cpc.nome} mediano`, align: 'right', cell: (g) => <span className="whitespace-nowrap">{formatMoney(g.median_cpc)}</span> },
    { id: 'cvr', header: 'Conversão mediana', align: 'right', cell: (g) => <span className="whitespace-nowrap">{formatPercent(g.median_cvr_percent, { decimals: 2 })}</span> },
  ]
  return (
    <Section
      id="perfis" step="4 · O que se repete" title="Perfis de anúncio"
      question="Agrupamento (K-means) por gasto, custo por clique, conversão e retorno. Os nomes descrevem o grupo: não são uma recomendação."
    >
      {p.status !== 'ok' || !p.groups ? (
        <EmptyState title="Poucos anúncios para agrupar" description={p.reason ?? 'Importe um relatório com mais anúncios com cliques.'} />
      ) : (
        <>
          <p className="m-0 text-sm text-text">
            {p.k} perfis encontrados. Estrutura <strong>{p.structure}</strong>
            {p.silhouette != null && <> (silhueta {num(p.silhouette, 2)}; acima de 0,20 os grupos são distintos)</>}.
            {p.note ? ` ${p.note}` : ''}
          </p>
          <Chart option={profilesOption(p)} height={420} label="Mapa de gasto e retorno de cada anúncio, com uma cor por perfil" />
          <p className="m-0 text-xs text-muted">
            Segure Ctrl e use a roda do mouse para dar zoom no mapa; o ícone no canto do gráfico desfaz.
            {p.sampled ? ' O mapa mostra uma amostra dos anúncios; a tabela abaixo conta todos.' : ''}
          </p>
          <DataTable rows={p.groups} columns={columns} getRowId={(g) => String(g.cluster)} pageSize={10} caption="Perfis de anúncio" />
        </>
      )}
    </Section>
  )
}

export function TermsSection({ panel }: { panel: Panel }) {
  const t = panel.terms
  const columns: DataColumn<Term>[] = [
    { id: 'term', header: 'Termo', sortValue: (i) => i.term, cell: (i) => <strong className="text-ink">{i.term}</strong> },
    { id: 'ads', header: 'Anúncios', align: 'right', sortValue: (i) => i.ads, cell: (i) => formatInteger(i.ads) },
    { id: 'spend', header: MEDIDAS.gasto_ads.nome, align: 'right', sortValue: (i) => Number(i.spend), cell: (i) => <span className="whitespace-nowrap">{formatMoney(i.spend)}</span> },
    { id: 'roas', header: MEDIDAS.roas.nome, align: 'right', sortValue: (i) => (i.roas == null ? null : Number(i.roas)), cell: (i) => <span className="whitespace-nowrap">{formatMultiple(i.roas)}</span> },
    { id: 'ci', header: 'Intervalo de 95%', align: 'right', cell: (i) => <span className="whitespace-nowrap">{range(i.roas_ci, 1)}</span> },
    { id: 'signal', header: 'Frente à conta', cell: (i) => <StatusPill tone={SIGNAL_TONE[i.signal]}>{SIGNAL_LABEL[i.signal]}</StatusPill> },
  ]
  return (
    <Section
      id="termos" step="4 · O que se repete" title="Termos dos títulos"
      question="Palavras que se repetem em muitos anúncios e o retorno que acompanha cada uma. É associação, não efeito do texto."
    >
      {t.status !== 'ok' ? (
        <EmptyState title="Poucos termos repetidos" description={t.reason ?? 'Não há texto repetido o bastante para comparar.'} />
      ) : (
        <>
          <Chart option={termsOption(t.items, panel.totals.roas)} height={Math.max(220, Math.min(14, t.items.length) * 28 + 60)} label="ROAS dos termos mais frequentes nos títulos, contra o ROAS da conta" />
          <p className="m-0 text-xs text-muted">
            Verde: acima do ROAS da conta. Laranja: abaixo. Cinza: sem diferença relevante (o intervalo de 95% inclui a conta ou a
            diferença é menor que 5%). A linha tracejada é o ROAS da conta.
          </p>
          {t.note && <p className="m-0 text-xs text-muted">{t.note}</p>}
          <DataTable rows={t.items} columns={columns} getRowId={(i) => i.term} pageSize={10} caption="Termos dos títulos" />
        </>
      )}
    </Section>
  )
}

// ------------------------------------------------------------------------------------------------ cobertura e leitura

export function CoverageSection({ panel }: { panel: Panel }) {
  return (
    <Section
      id="cobertura" step="5 · Até onde dá para ir" title="Que análises esta base permite"
      question="Cada tipo de análise diz se há dado para ele. O que falta aparece com o motivo, nunca com número inventado."
    >
      <ul className="m-0 grid list-none grid-cols-1 gap-3 p-0 md:grid-cols-2 xl:grid-cols-3">
        {panel.coverage.map((item) => {
          const meta = COVERAGE_TONE[item.status] ?? COVERAGE_TONE.indisponivel
          return (
            <li key={item.type} className="flex flex-col gap-1.5 rounded-md border border-line-subtle bg-surface-subtle p-3">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-sm text-ink">{item.label}</strong>
                <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
              </div>
              <p className="m-0 text-xs text-muted">{item.note}</p>
              {item.where !== '-' && <p className="m-0 text-xs text-faint">Onde: {item.where}</p>}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

export function HowToRead({ items }: { items: string[] }) {
  if (items.length === 0) return null
  return (
    <details className="rounded-lg border border-line bg-surface p-4">
      <summary className="cursor-pointer text-sm font-semibold text-ink">Como ler este painel</summary>
      <ul className="m-0 mt-3 flex list-disc flex-col gap-1.5 pl-5 text-sm text-text">
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </details>
  )
}
