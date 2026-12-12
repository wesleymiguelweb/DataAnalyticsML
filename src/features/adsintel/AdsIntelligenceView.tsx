import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button } from '../../design-system/Button'
import { EmptyState, SourceNote } from '../../design-system/primitives'
import { QueryBoundary } from '../../design-system/QueryBoundary'
import { FONTES } from '../../../frontend/contracts/glossary'
import { api } from '../../lib/api'
import { formatDate, formatDateTime } from '../../lib/format'
import { AdsTable } from './AdsTable'
import type { CutId } from './cuts'
import { CampaignsSection, ConcentrationSection, CoverageSection, HowToRead, Kpis, ProfilesSection, ReconciliationNote, Section, StorySection, TermsSection, VerdictsSection } from './sections'
import { intelligenceSchema, isPanel, parseWith, type Panel } from './schema'

const BASE = '/api/v1/management/ads-intelligence'

const periodValue = (period: { from: string | null; to: string | null }) => `${period.from}_${period.to}`

/** Rola até a seção. Em ambiente sem `scrollIntoView` (testes) não faz nada. */
function goTo(id: string): void {
  document.getElementById(id)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
}

/**
 * Anúncios de Ads, do resultado à decisão: o que aconteceu, por que, o que revisar anúncio por anúncio e o que se repete.
 * Tudo vem calculado do servidor (relatório de Anúncios patrocinados): esta tela só apresenta, filtra e navega.
 * Nada aqui altera campanha, orçamento ou anúncio no Mercado Livre.
 */
export function AdsIntelligenceView({ onNavigate }: { onNavigate?: (view: string) => void }) {
  const [report, setReport] = useState<string | null>(null)
  const [cut, setCut] = useState<CutId>('all')
  const [campaign, setCampaign] = useState<string | null>(null)

  const query = useQuery({
    queryKey: ['ads-intelligence', report],
    queryFn: async () => parseWith(intelligenceSchema, await api<unknown>(`${BASE}${report ? `?report=${report}` : ''}`), 'o painel de anúncios'),
  })

  // Mesmo com a atualização falhando, a escolha de relatório continua disponível enquanto houver dado antigo na tela.
  const periods = query.data?.periods ?? []

  const openCut = (next: CutId) => {
    setCut(next)
    goTo('anuncios')
  }
  const openCampaign = (name: string) => {
    setCampaign(name)
    setCut('all')
    goTo('anuncios')
  }
  const chooseReport = (next: string) => {
    setReport(next)
    setCut('all')
    setCampaign(null)
  }

  return (
    <div className="content flex flex-col gap-6 font-sans">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl">
          <h2 className="m-0 text-xl font-bold text-ink">Anúncios de Ads</h2>
          <p className="m-0 mt-1 text-sm text-muted">
            Quem sustenta a receita, onde o dinheiro vaza e o que revisar, anúncio por anúncio. Cada anúncio é comparado com os outros da
            própria campanha. Receita e pedidos são os que o Mercado Ads atribui: não são lucro.
          </p>
        </div>
        {periods.length > 1 && (
          <label className="flex items-center gap-2 text-xs text-muted">
            Relatório
            <select
              value={report ?? ''} onChange={(event) => chooseReport(event.target.value)}
              className="h-9 rounded-sm border border-line-strong bg-surface px-2 font-sans text-sm text-ink"
            >
              <option value="">Todos os períodos</option>
              {periods.map((period) => (
                <option key={periodValue(period)} value={periodValue(period)}>{formatDate(period.from)} a {formatDate(period.to)}</option>
              ))}
            </select>
          </label>
        )}
      </header>

      <QueryBoundary query={query} lines={10}>
        {(data) => {
          if (!isPanel(data)) {
            return (
              <EmptyState
                title="Ainda não há relatório de Anúncios patrocinados"
                description={`Exporte em ${FONTES.ads_anuncio.onde_exportar} e envie em Importar planilhas. Sem ele não há gasto, cliques e pedidos por anúncio para comparar.`}
                action={onNavigate && <Button variant="primary" onClick={() => onNavigate('import')}>Importar planilhas</Button>}
              />
            )
          }
          return <PanelBody panel={data} report={report} cut={cut} campaign={campaign} onCutChange={openCut} onCampaignChange={setCampaign} onOpenCampaign={openCampaign} onNavigate={onNavigate} />
        }}
      </QueryBoundary>
    </div>
  )
}

function PanelBody({ panel, report, cut, campaign, onCutChange, onCampaignChange, onOpenCampaign, onNavigate }: {
  panel: Panel
  report: string | null
  cut: CutId
  campaign: string | null
  onCutChange: (cut: CutId) => void
  onCampaignChange: (campaign: string | null) => void
  onOpenCampaign: (campaign: string) => void
  onNavigate?: (view: string) => void
}) {
  return (
    <>
      <p className="m-0 text-xs text-muted">
        Relatório de {formatDate(panel.period.from)} a {formatDate(panel.period.to)}
        {panel.period.days ? ` (${panel.period.days} dias com dados)` : ''}
        {panel.period.scope === 'todos' && panel.periods.length > 1
          ? `, somando ${panel.periods.length} períodos que não se sobrepõem: um anúncio aparece uma vez por período no arquivo.`
          : ': um período fechado, por isso o recorte de período do topo não muda este painel.'}
      </p>
      <Kpis panel={panel} />
      <ReconciliationNote panel={panel} onNavigate={onNavigate} />
      <StorySection panel={panel} onOpenCut={onCutChange} onGoTo={goTo} />
      <ConcentrationSection panel={panel} />
      <VerdictsSection panel={panel} onOpenCut={onCutChange} />
      <CampaignsSection panel={panel} onOpenCampaign={onOpenCampaign} />
      <Section
        id="anuncios" step="3 · O que fazer" title="Anúncio por anúncio"
        question="Escolha um recorte e clique no título para ver a evidência, a ação sugerida e a regra de parada. As ações são hipóteses a testar: nada é alterado no Mercado Livre."
      >
        <AdsTable panel={panel} report={report} cut={cut} campaign={campaign} onCutChange={onCutChange} onCampaignChange={onCampaignChange} />
      </Section>
      <ProfilesSection panel={panel} />
      <TermsSection panel={panel} />
      <CoverageSection panel={panel} />
      <HowToRead items={panel.how_to_read} />
      <footer>
        <SourceNote>
          Fonte: {panel.source ?? 'relatório de Anúncios patrocinados'}
          {panel.data_as_of ? ` · dados até ${formatDate(panel.data_as_of)}` : ''}
          {panel.calculated_at ? ` · calculado em ${formatDateTime(panel.calculated_at)}` : ''}
          {' '}· valores do relatório importado, sem leitura em tempo real do Mercado Livre
        </SourceNote>
      </footer>
    </>
  )
}
