import { useMemo, useState } from 'react'
import { usePagedQuery } from '../../api/usePagedQuery'
import { Chart } from '../../design-system/Chart'
import { DataTable, type DataColumn } from '../../design-system/DataTable'
import { Callout, EmptyState, SourceNote, StatusPill } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { PALETTES } from '../../lib/chartTheme'
import { formatDate, formatDateTime, formatInteger, formatMoney, formatMultiple, formatPercent } from '../../lib/format'
import { useThemeMode } from '../../lib/theme'
import { ROLE_TONE, VERDICTS, type Allocation, type AllocationItem, type AllocationOk } from './allocationModel'
import { parseMoneyInput } from './budgetStatus'

const CARD = 'rounded-md border border-line bg-surface p-4'
const TH = 'px-3 py-2 text-left text-xs font-semibold text-muted'
const TD = 'px-3 py-2 align-top text-sm text-ink'
const NUM = 'text-right tabular-nums'
const INPUT = 'h-9 rounded-sm border border-line-strong bg-surface px-2 text-sm text-ink'
const pct = (v: string | null) => formatPercent(v, { decimals: 0 })

function Brands({ data, onPick }: { data: AllocationOk; onPick: (brand: string) => void }) {
  return (
    <section className="flex flex-col gap-2" aria-labelledby="alloc-brands">
      <h3 id="alloc-brands" className="m-0 text-base font-bold text-ink">Marcas</h3>
      <div className={`${CARD} overflow-x-auto p-0`}>
        <table className="w-full min-w-[720px] border-collapse">
          <caption className="sr-only">Verba, gasto e força de cada marca; escolha uma para ver a distribuição</caption>
          <thead><tr className="border-b border-line">
            <th className={TH}>Marca</th><th className={`${TH} text-right`}>Verba do mês</th><th className={`${TH} text-right`}>Gasto em 30 dias</th><th className={`${TH} text-right`}>ROAS</th>
            <th className={`${TH} text-right`}>Vendas vindas de Ads</th><th className={`${TH} text-right`}>Gasto em quem já vende sem Ads</th>
          </tr></thead>
          <tbody>{data.brands.map((b) => (
            <tr key={b.brand} className={`border-b border-line last:border-0 ${b.brand === data.brand ? 'bg-neutral-soft' : ''}`}>
              <td className={TD}><button type="button" className="link-button font-semibold" aria-pressed={b.brand === data.brand} onClick={() => onPick(b.brand)}>{b.brand}</button></td>
              <td className={`${TD} ${NUM}`}>{b.budget === null ? 'não definida' : formatMoney(b.budget)}</td>
              <td className={`${TD} ${NUM}`}>{formatMoney(b.pace_month)}{b.limit_month !== null && <small className="block text-xs text-muted">limites somam {formatMoney(b.limit_month)}</small>}</td>
              <td className={`${TD} ${NUM}`}>{formatMultiple(b.roas)}</td>
              <td className={`${TD} ${NUM}`}>{pct(b.ads_share_pct)}</td>
              <td className={`${TD} ${NUM}`}>{pct(b.strong_share_pct)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {data.unbranded.listings > 0 && <p className="m-0 text-sm text-muted">Fora da tabela: {formatInteger(data.unbranded.listings)} anúncios sem marca conhecida, com {formatMoney(data.unbranded.now)} em 30 dias. Estão só em campanhas sem marca no nome.</p>}
    </section>
  )
}

function Budget({ data, onSimulate, onEditRules }: { data: AllocationOk; onSimulate: (budget: string | null) => void; onEditRules: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const b = data.budget
  const from = b.source === 'simulada' ? 'valor simulado' : b.source === 'regra' ? 'limite mensal da marca' : 'sem verba definida: usa o gasto atual'
  const tiles = [
    { label: 'Verba para 30 dias', value: formatMoney(b.amount), foot: from },
    { label: 'Gasto no ritmo atual', value: formatMoney(b.now), foot: data.pace ? `ritmo de ${formatDate(data.pace.from)} a ${formatDate(data.pace.to)}` : '' },
    { label: 'Com destino', value: formatMoney(b.planned), foot: Number(b.leftover) > 1 ? `${formatMoney(b.leftover)} sem destino com evidência` : 'verba toda distribuída' },
    { label: 'Em quem já vende sem Ads', value: `${pct(data.strong.now_pct)} → ${pct(data.strong.next_pct)}`, foot: 'parcela do gasto, hoje e na proposta' },
  ]
  const submit = () => {
    const parsed = parseMoneyInput(text)
    if (!parsed || parsed === 'invalid') { setError('Informe um valor em reais, como 1.500,00.'); return }
    setError('')
    onSimulate(parsed)
  }
  return (
    <section className="flex flex-col gap-3" aria-label="Verba da marca">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
        {tiles.map((t) => (
          <article key={t.label} className={CARD}><span className="text-xs text-muted">{t.label}</span><strong className="block text-xl font-bold text-ink tabular-nums">{t.value}</strong><small className="text-xs text-muted">{t.foot}</small></article>
        ))}
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); submit() }}>
        <label className="flex flex-col gap-1 text-xs text-muted">Simular outra verba (R$ em 30 dias)
          <input className={`${INPUT} w-48`} inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} placeholder="1.500,00" aria-invalid={error !== ''} />
        </label>
        <button type="submit" className="primary-button">Simular</button>
        {b.source === 'simulada' && <button type="button" className="secondary-button" onClick={() => { setText(''); onSimulate(null) }}>Voltar</button>}
        {b.saved === null && <button type="button" className="secondary-button" onClick={onEditRules}>Definir a verba da marca</button>}
      </form>
      {error && <p role="alert" className="m-0 text-sm text-negative">{error}</p>}
    </section>
  )
}

function Roles({ data }: { data: AllocationOk }) {
  const c = PALETTES[useThemeMode()]
  const rows = useMemo(() => [...data.roles].reverse(), [data.roles])
  const option = useMemo(() => ({
    grid: { left: 8, right: 72, top: 4, bottom: 4, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: (v: unknown) => formatMoney(v == null ? null : String(v)) },
    xAxis: { type: 'value', show: false },
    yAxis: { type: 'category', data: rows.map((r) => r.label), axisTick: { show: false }, axisLine: { show: false }, axisLabel: { color: c.n500 } },
    series: [{ name: 'Proposta', key: 'amount' as const, color: c.blue }, { name: 'Hoje', key: 'now' as const, color: c.n300 }].map((s) => ({
      name: s.name, type: 'bar', barMaxWidth: 12, data: rows.map((r) => r[s.key]), itemStyle: { color: s.color, borderRadius: [0, 4, 4, 0] },
      label: { show: true, position: 'right', color: c.n500, fontSize: 11, formatter: (p: { value: unknown }) => formatMoney(String(p.value)) },
    })),
  }), [rows, c])
  if (rows.length === 0) return null
  return (
    <section className={`${CARD} flex flex-col gap-3`} aria-labelledby="alloc-roles">
      <div>
        <h3 id="alloc-roles" className="m-0 text-base font-bold text-ink">Para onde o dinheiro vai e para onde deveria ir</h3>
        <p className="m-0 text-sm text-muted">Gasto de 30 dias por papel do anúncio.</p>
      </div>
      <ul className="m-0 flex list-none gap-4 p-0 text-xs text-muted">
        {[['Hoje', c.n300], ['Proposta', c.blue]].map(([label, color]) => <li key={label} className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: color }} aria-hidden />{label}</li>)}
      </ul>
      <Chart label={`Gasto de 30 dias da ${data.brand} por papel do anúncio, hoje e na proposta: ${data.roles.map((r) => `${r.label} ${formatMoney(r.now)} e ${formatMoney(r.amount)}`).join('; ')}`} option={option} style={{ height: 24 + rows.length * 42 }} />
      <dl className="m-0 grid gap-x-6 gap-y-1 text-sm [grid-template-columns:repeat(auto-fit,minmax(min(100%,22rem),1fr))]">
        {data.roles.map((r) => <div key={r.id}><dt className="inline font-semibold text-ink">{r.label} ({formatInteger(r.listings)}). </dt><dd className="m-0 inline text-muted">{r.help}</dd></div>)}
      </dl>
    </section>
  )
}

function Campaigns({ data }: { data: AllocationOk }) {
  if (data.campaigns.length === 0) return null
  return (
    <section className="flex flex-col gap-2" aria-labelledby="alloc-campaigns">
      <div>
        <h3 id="alloc-campaigns" className="m-0 text-lg font-bold text-ink">Como fazer isso no Mercado Livre</h3>
        <p className="m-0 max-w-4xl text-sm text-muted">Lá o orçamento é da campanha, não do anúncio. O que você controla é quais anúncios dividem o mesmo limite.</p>
      </div>
      {data.dedicated && (
        <Callout tone="info" title={`Separe ${data.dedicated.listings} anúncios fortes em uma campanha própria, com cerca de ${formatMoney(data.dedicated.day)} por dia`}>
          Hoje eles dividem limite com anúncios mais fracos{data.dedicated.campaigns > 1 ? ` em ${data.dedicated.campaigns} campanhas` : ''}. Filtre por Escalar e Testar na lista abaixo. Mudar de campanha reinicia a observação de 14 dias.
        </Callout>
      )}
      <div className={`${CARD} overflow-x-auto p-0`}>
        <table className="w-full min-w-[720px] border-collapse">
          <caption className="sr-only">Gasto por dia de cada campanha, hoje e na proposta, e o que mudar nela</caption>
          <thead><tr className="border-b border-line"><th className={TH}>Campanha</th><th className={`${TH} text-right`}>Limite por dia</th><th className={`${TH} text-right`}>Gasto por dia</th><th className={`${TH} text-right`}>Proposta</th><th className={TH}>O que mudar</th></tr></thead>
          <tbody>{data.campaigns.map((c) => {
            const todo = [c.remove > 0 && `tirar ${formatInteger(c.remove)}`, c.scale > 0 && `dar espaço a ${formatInteger(c.scale)}`, c.fix > 0 && `corrigir ${formatInteger(c.fix)}`].filter(Boolean)
            return (
              <tr key={c.campaign} className="border-b border-line last:border-0">
                <td className={`${TD} font-semibold`}>{c.campaign}{c.shared && <small className="block text-xs font-normal text-muted">tem outras marcas; aqui só a parte da {data.brand}</small>}</td>
                <td className={`${TD} ${NUM}`}>{formatMoney(c.limit_day)}</td><td className={`${TD} ${NUM}`}>{formatMoney(c.now_day)}</td><td className={`${TD} ${NUM}`}>{formatMoney(c.want_day)}</td>
                <td className={TD}>{todo.length ? `${todo.join(', ')} anúncios` : 'nada'}<small className="block text-xs text-muted">{formatInteger(c.listings)} com gasto</small></td>
              </tr>
            )
          })}</tbody>
        </table>
      </div>
    </section>
  )
}

function Evidence({ data }: { data: AllocationOk }) {
  const { tests, signals } = data.evidence
  return (
    <details className={CARD}>
      <summary className="cursor-pointer text-sm font-semibold text-ink">Por que confiar nesta ordem: teste às cegas com os seus dados</summary>
      <div className="mt-3 flex flex-col gap-3 text-sm leading-relaxed text-ink">
        {tests.length === 0 ? <p className="m-0">Ainda não há dois períodos seguidos do relatório de Anúncios patrocinados. Veja em Qualidade dos dados quais arquivos baixar.</p> : <>
          <p className="m-0">Para cada período, o app olhou só o que se sabia antes dele e conferiu o retorno que veio depois. O número compara com a média da própria marca no mesmo período: 1,40x rendeu 40% mais. Entre parênteses, a faixa em que o valor cai em 80% das reamostragens; se ela inclui 1,00x, pode ser acaso.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse">
              <caption className="sr-only">Retorno de cada sinal contra a média da marca, por período testado</caption>
              <thead><tr className="border-b border-line"><th className={TH}>O que se sabia antes</th>{tests.map((t) => <th key={t.from} className={`${TH} text-right`}>{formatDate(t.from)} a {formatDate(t.to)}</th>)}<th className={TH}>Conclusão</th></tr></thead>
              <tbody>{signals.map((s) => (
                <tr key={s.id} className="border-b border-line last:border-0">
                  <td className={TD}>{s.label}</td>
                  {s.results.map((r, i) => <td key={tests[i].from} className={`${TD} ${NUM}`}>{formatMultiple(r.index)}{r.low !== null && <small className="block text-xs text-muted">({formatMultiple(r.low)} a {formatMultiple(r.high)}) · {r.listings} anúncios</small>}</td>)}
                  <td className={TD}><StatusPill tone={VERDICTS[s.verdict].tone}>{VERDICTS[s.verdict].label}</StatusPill></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="m-0 text-muted">{tests.length < 3 ? `Só ${tests.length} ${tests.length === 1 ? 'período testado' : 'períodos testados'}: é indício, não lei. ` : ''}O corte de 10 vendas foi escolhido olhando os períodos até dezembro de 2026; só os seguintes confirmam de fato. Isto mostra associação. Gastar mais em um anúncio forte pode render menos por real do que ele rende hoje; por isso o aumento é por etapas.</p>
        </>}
      </div>
    </details>
  )
}

const COLUMNS: DataColumn<AllocationItem>[] = [
  { id: 'title', header: 'Anúncio', cell: (i) => <><span className="text-ink">{i.title ?? 'Sem título'}</span><small className="block text-xs text-muted">MLB{i.listing_id}{i.campaign && ` · ${i.campaign}`}</small></> },
  { id: 'role', header: 'Papel e motivo', cell: (i) => <div className="min-w-56"><StatusPill tone={ROLE_TONE[i.role]}>{i.queued ? 'Testar depois' : i.role_label}</StatusPill><small className="mt-1 block text-xs text-muted">{i.reason}</small></div> },
  { id: 'now', header: 'Hoje', align: 'right', cell: (i) => <span className="whitespace-nowrap">{formatMoney(i.now)}</span> },
  { id: 'amount', header: 'Proposta', align: 'right', cell: (i) => <strong className="whitespace-nowrap">{formatMoney(i.amount)}</strong> },
  { id: 'roas', header: 'ROAS', align: 'right', cell: (i) => <>{i.clicks > 0 ? formatMultiple(i.roas) : '—'}<small className="block text-xs text-muted">{formatInteger(i.orders)} {i.orders === 1 ? 'pedido' : 'pedidos'}, {formatInteger(i.clicks)} cliques</small></> },
  { id: 'organic', header: 'Vendas orgânicas', align: 'right', cell: (i) => <>{formatInteger(i.organic)}<small className="block text-xs text-muted">{i.ads_share_pct === null ? 'sem venda' : `${pct(i.ads_share_pct)} da receita vem de Ads`}</small></> },
  { id: 'stock', header: 'Estoque', align: 'right', cell: (i) => (i.stock === null ? <span className="text-muted">sem dado</span> : formatInteger(i.stock)) },
]

/** Onde colocar a verba da marca, anúncio por anúncio. O servidor decide papel e valor; regras em docs/contracts/brand_allocation.md. */
export function BrandAllocationPanel({ month, onEditRules, onNavigate }: { month: string; onEditRules: () => void; onNavigate?: (view: string) => void }) {
  const [brand, setBrand] = useState<string | null>(null)
  const [budget, setBudget] = useState<string | null>(null)
  const [role, setRole] = useState('')
  const [search, setSearch] = useState('')
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries({ month, brand, budget, role, search: search.trim() })) if (v) params.set(k, v)
  const paged = usePagedQuery<AllocationItem, Partial<AllocationOk>>({ key: ['brand-allocation', month, brand, budget, role, search.trim()], path: `/api/v1/management/brand-allocation${params.size ? `?${params}` : ''}` })
  const pick = (next: string) => { setBrand(next); setBudget(null); setRole(''); setSearch(''); paged.setPage(1) }
  return (
    <QueryBoundary query={paged.query} lines={10}>
      {(raw) => {
        const data = raw as unknown as Allocation
        if (data.status === 'unavailable') return <EmptyState title="Ainda não dá para distribuir a verba" description={data.reason} action={onNavigate && <button type="button" className="primary-button" onClick={() => onNavigate('import')}>Importar planilha</button>} />
        return (
          <div className="flex flex-col gap-6">
            <section className="flex flex-col gap-2">
              <h3 className="m-0 text-2xl leading-tight font-bold text-ink">{data.headline}</h3>
              {data.findings.map((f) => <p key={f} className="m-0 max-w-4xl text-sm leading-relaxed text-muted">{f}</p>)}
            </section>
            <Brands data={data} onPick={pick} />
            <Budget key={data.brand} data={data} onSimulate={(v) => { setBudget(v); paged.setPage(1) }} onEditRules={onEditRules} />
            {data.gaps.length > 0 && (
              <Callout tone="warning" title="O que esta distribuição ainda não enxerga">
                <ul className="m-0 flex flex-col gap-1 pl-5">{data.gaps.map((g) => <li key={g.id}>{g.text}{g.view && onNavigate && <> <button type="button" className="link-button" onClick={() => onNavigate(g.view!)}>{g.id === 'custo' ? 'Informar custos' : 'Importar estoque'}</button></>}</li>)}</ul>
              </Callout>
            )}
            <Roles data={data} />
            <Campaigns data={data} />
            <section className="flex flex-col gap-3" aria-labelledby="alloc-list">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h3 id="alloc-list" className="m-0 text-lg font-bold text-ink">Anúncio por anúncio</h3>
                  <p className="m-0 text-sm text-muted">Na ordem em que recebem verba. Valores para 30 dias.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select aria-label="Papel do anúncio" className={INPUT} value={role} onChange={(e) => { setRole(e.target.value); paged.setPage(1) }}>
                    <option value="">Todos os papéis</option>
                    {data.roles.map((r) => <option key={r.id} value={r.id}>{r.label} ({r.listings})</option>)}
                  </select>
                  <input aria-label="Buscar anúncio" className={`${INPUT} w-52`} placeholder="Título ou MLB" value={search} onChange={(e) => { setSearch(e.target.value); paged.setPage(1) }} />
                </div>
              </div>
              <DataTable rows={data.items} columns={COLUMNS} getRowId={(i) => i.listing_id} caption={`Verba proposta para cada anúncio da ${data.brand}`}
                empty={{ title: 'Nenhum anúncio neste filtro', description: 'Troque o papel ou a busca.' }}
                server={{ page: paged.page, pageSize: paged.pageSize, total: data.filtered_total, onPageChange: paged.setPage, onPageSizeChange: paged.setPageSize, busy: paged.busy }} />
            </section>
            <Evidence data={data} />
            <SourceNote>
              Anúncios patrocinados{data.window && ` de ${formatDate(data.window.from)} a ${formatDate(data.window.to)}`} e vendas das últimas 12 semanas · valores propostos são hipótese, nada é enviado ao Mercado Livre · calculado em {formatDateTime(data.calculated_at)}
            </SourceNote>
          </div>
        )
      }}
    </QueryBoundary>
  )
}
