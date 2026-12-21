import { useState } from 'react'
import { Callout, SegmentedControl } from '../../design-system/primitives'

type GuideSection = 'sql' | 'pandas' | 'dax'

const SECTIONS: Array<{
  id: GuideSection
  label: string
  title: string
  subtitle: string
  items: Array<{ term: string; description: string }>
  note: string
}> = [
  {
    id: 'sql',
    label: 'SQL',
    title: 'SQL — consultar e relacionar',
    subtitle: 'Escolher dados, filtrar e resumir o que já foi importado.',
    items: [
      { term: 'SELECT + FROM', description: 'escolher colunas e a origem (tabela/visão)' },
      { term: 'WHERE', description: 'filtrar linhas por período, status ou campanha' },
      { term: 'GROUP BY', description: 'formar grupos (mês, campanha, SKU) antes de agregar' },
      { term: 'SUM, COUNT, AVG', description: 'resumir valores; razões nascem de somas, não da média de percentuais' },
      { term: 'ORDER BY', description: 'ordenar a saída (ranking, mais recente primeiro)' },
      { term: 'INNER JOIN e LEFT JOIN', description: 'relacionar tabelas por ID; LEFT mantém o lado esquerdo quando não há par' },
    ],
    note: 'No Laboratório SQL do app, só SELECT/WITH é aceito e a saída é limitada/truncada.',
  },
  {
    id: 'pandas',
    label: 'Pandas',
    title: 'Pandas — explorar e tratar',
    subtitle: 'Perfilar, filtrar e agregar antes de publicar qualquer número.',
    items: [
      { term: 'pd.read_csv()', description: 'ler arquivos CSV (neste app, XLSX/CSV passam pelo parser com preview e quarentena)' },
      { term: 'df.head() e df.tail()', description: 'ver amostras do começo e do fim' },
      { term: 'df.info() e df.describe()', description: 'inspecionar tipos, contagens e distribuição' },
      { term: 'df["coluna"]', description: 'selecionar uma coluna' },
      { term: 'df[df["coluna"] > x]', description: 'filtrar linhas (x é um valor definido no exercício)' },
      { term: 'df.groupby()', description: 'agrupar por dimensão para somar no mesmo grão' },
      { term: 'df.sort_values()', description: 'ordenar por uma ou mais colunas' },
      { term: 'df.isnull().sum()', description: 'contar nulos por coluna antes de decidir qualquer tratamento' },
      { term: 'df.fillna() e df.dropna()', description: 'tratar ausências — só depois de entender a regra do negócio abaixo' },
    ],
    note: 'Aqui, nulo nunca vira zero silenciosamente: ausente é unavailable/—, com o motivo em quarentena.',
  },
  {
    id: 'dax',
    label: 'DAX',
    title: 'DAX — cálculos no Power BI',
    subtitle: 'Medidas com contexto de filtro; denominador zero vira branco, não erro.',
    items: [
      { term: 'CALCULATE', description: 'avaliar uma expressão com contexto de filtro modificado' },
      { term: 'FILTER e ALL', description: 'trabalhar com filtros e ignorar o filtro do eixo quando preciso' },
      { term: 'SUM e COUNT', description: 'agregar valores a partir das somas (razão = soma ÷ soma)' },
      { term: 'DIVIDE', description: 'dividir com alternativa para divisor zero (retorna branco)' },
      { term: 'IF e SWITCH', description: 'aplicar condições por faixa, status ou período' },
      { term: 'VALUES', description: 'obter valores distintos; o branco adicional não é categoria financeira' },
      { term: 'RELATED', description: 'buscar um valor por relacionamento (nunca por título)' },
    ],
    note: 'Percentuais no app já vêm em pontos percentuais: formatter não multiplica por 100 de novo.',
  },
]

/**
 * Guia rápido de fundamentos (SQL • Pandas • DAX) a partir do cheat-sheet “Dados: uma base
 * para começar”, adaptado às regras financeiras do app: nulo nunca vira zero, razão sobre
 * somas, branco não é categoria e join é por ID. Só apresenta — nenhum cálculo aqui.
 */
export function DataFundamentalsGuide() {
  const [section, setSection] = useState<GuideSection>('sql')
  const active = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0]

  return (
    <section aria-label="Guia de fundamentos de dados" className="flex flex-col gap-3">
      <SegmentedControl
        value={section}
        onChange={setSection}
        ariaLabel="Linguagem do guia de fundamentos"
        options={SECTIONS.map((item) => ({ value: item.id, label: item.label }))}
      />
      <div>
        <h4 className="m-0 text-sm font-bold text-ink">{active.title}</h4>
        <p className="m-0 mt-1 text-xs text-muted">{active.subtitle}</p>
        <ul className="m-0 mt-3 flex list-none flex-col gap-1.5 p-0">
          {active.items.map((item) => (
            <li key={item.term} className="flex flex-wrap items-baseline gap-x-2 text-xs leading-relaxed text-text">
              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] font-semibold text-text">{item.term}</code>
              <span>{item.description}</span>
            </li>
          ))}
        </ul>
      </div>
      <Callout tone="warning" title="Antes de tratar nulos, entenda a regra do negócio">
        {active.note} Preço, CMV, tarifa, frete e Ads ausentes ficam indisponíveis — nunca zero disfarçado.
      </Callout>
      <p className="m-0 text-xs text-faint">
        Use como ponto de partida. Pratique em projetos e aprenda a explicar suas decisões. Recursos de linguagens
        diferentes, não uma lista universal de requisitos para vagas.
      </p>
    </section>
  )
}
