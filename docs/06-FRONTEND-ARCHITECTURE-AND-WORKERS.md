# 06 — Arquitetura do frontend, filtros globais e Web Workers

**Status:** arquitetura-alvo; o app React e algumas telas estão implementados, mas Zustand, `src/app/`, `src/services/`, `src/hooks/`, Web Worker e filtros globais completos ainda não. Stack instalada: `package.json`.  
**Pré-requisitos:** `00`–`05`.  
**Realidade do repositório:** o app React está em `src/` (não em `frontend/`). Design system em `src/design-system`. Contratos Zod em `src/features/skus/schema.ts` e `frontend/contracts/analytics.schema.ts`.

---

## 1. princípios de UI

1. Componentes **apresentam** dados; não calculam margem, ACOS, ROAS, TACOS, CPC nem qualquer métrica de negócio.
2. Nenhum componente chama a API do Mercado Livre. Toda chamada passa por `src/lib/api.ts` → API da aplicação.
3. Dinheiro vem como string decimal e é formatado por `src/lib/format.ts`. Nunca `Number(value)`.
4. Percentual chega em pontos percentuais; exibir sufixo literal `%` sem multiplicar por 100.
5. `null` nunca vira zero. Estados `unavailable`, `partial`, `estimated`, `stale`, `error`, `permission denied` são primeiro-class.
6. Toda tela declara período, moeda, origem, cobertura, `data_as_of`, `calculated_at` e versão do catálogo.

---

## 2. Estrutura de pastas

```text
src/
├─ app/
│  ├─ AppShell.tsx            # sidebar, topbar, navegação
│  ├─ QueryProvider.tsx
│  └─ routes.ts
├─ design-system/
│  ├─ tokens.css
│  ├─ primitives.tsx / primitives.css
│  └─ README.md               # quando usar cada primitiva
├─ contracts/
│  ├─ analytics.ts
│  └─ analytics.schema.ts     # Zod alinhado ao OpenAPI
├─ features/
│  ├─ skus/                   # Central de SKUs (implementada)
│  ├─ cockpit/                # visão executiva
│  ├─ portfolio/              # inteligência de portfólio
│  ├─ risk/                   # raio-X de risco e anomalias
│  ├─ analyst/                # mesa do analista
│  ├─ reporting/              # solicitação de exportações
│  ├─ admin/                  # CRUD, quarentena, backup/restore, privacidade
│  ├─ manual/                 # cadastro/simulação unitária e total
│  └─ alerts/                 # fila de exceções
├─ services/
│  ├─ api.ts                  # cliente HTTP único (reexporta lib/api)
│  ├─ analytics.ts            # hooks de consulta
│  └─ events.ts               # listener SSE
├─ hooks/
│  ├─ useAnalyticsQuery.ts
│  ├─ useReadiness.ts
│  └─ useFilters.ts
├─ workers/
│  └─ analytics.worker.ts
├─ lib/
│  ├─ format.ts               # único formatador monetário/percentual
│  ├─ csv.ts                  # escape de formula injection
│  └─ queryKey.ts             # composição canônica da chave
└─ main.tsx
```

---

## 3. Estado global de filtros (Zustand)

```ts
type AnalyticsFilters = {
  workspaceId: string
  profileId: string
  dataSourceIds: string[]
  period: { start?: string; end?: string; preset?: '7d' | '30d' | '90d' | '365d' }
  currency?: string
  timezone: string
  grain: 'account' | 'category' | 'campaign' | 'sku'
  category?: string
  curve?: 'A' | 'B' | 'C'
  logistics?: 'full' | 'flex' | 'agencia' | 'proprio'
  channel?: 'organic' | 'paid' | 'both'
  promotionType?: 'normal' | 'flash' | 'campaign' | 'coupon' | 'cofunded'
  signal?: string
  search?: string
}

type FilterStore = {
  filters: AnalyticsFilters
  setFilter: <K extends keyof AnalyticsFilters>(key: K, value: AnalyticsFilters[K]) => void
  clear: () => void
  drill: (level: AnalyticsFilters['grain'], id: string) => void
}
```

- `drill` atualiza o grão e o filtro correspondente; todos os gráficos reagem ao mesmo estado.
- Filtros inválidos são normalizados no servidor; o cliente nunca assume permissão a partir de um ID enviado.
- Trocar de perfil limpa filtos incompatíveis e invalida queries.

---

## 4. TanStack Query — chaves canônicas

```ts
export const analyticsKey = (base: string, f: AnalyticsFilters, extra: object = []) => [
  base,
  f.workspaceId,
  f.profileId,
  [...f.dataSourceIds].sort(),
  f.period,
  f.currency,
  f.timezone,
  f.grain,
  f.category,
  f.curve,
  f.logistics,
  f.channel,
  f.promotionType,
  f.signal,
  f.search,
  ...extra,
]
```

- `staleTime` curto para dados operacionais; `refetchOnWindowFocus` configurável.
- Invalidação por evento SSE: ao receber `import.completed`, invalidar chaves cujo `batch_id` afetado aparece naquele recorte.
- Nenhuma mutation altera diretamente o cache de métrica; sempre invalida e refetch.

---

## 5. Portões de prontidão na interface

```tsx
function GatedPanel({ module, children }: { module: ModuleId; children: ReactNode }) {
  const gate = useReadiness(module)
  if (!gate.enabled) {
    return <LockedPanel reason={gate.reason} action={gate.suggestedAction} />
  }
  return <>{children}</>
}
```

- `LockedPanel` diz exatamente qual insumo falta e oferece ação contextual ("Completar custos", "Importar Ads").
- Nunca renderizar gráfico vazio como se fosse zero.
- KPI incompleto abre "Completar dados" e lista as métricas afetadas antes da edição.

### 5.1 Modo privacidade

Botão `Eye/EyeOff` no header. Ao ativar, a aplicação refaz as queries com `mask_sensitive_costs=true`: o **servidor** remove `cmv`, margem em R$ e lucro consolidado do payload. Esconder por CSS é insuficiente — qualquer leak no JSON seria vazamento de informação financeira.

### 5.2 Entrada e simulação manual (`useManualSkuCalculator`)

Perfil sem planilha nem OAuth usa o mesmo fluxo dos demais módulos:

```ts
const inputs = useState<ManualSkuInputs>({ sku, title, category, listingType, salePrice,
  cmvUnit, packagingCost, shippingCost, taxRatePct, commissionRatePct,
  fixedFeeBRL, discountBRL, unitsSold, adsSpendTotal })
const result = useMemo(() => calculateUnitAndTotal(inputs), [inputs])
const commit = useCallback(() => api.post('/api/v1/manual/commit', result), [result])
```

- `useMemo` devolve `{ unit: {...}, total: {...}, warnings }` com dinheiro em string decimal e percentual em pontos percentuais.
- `unit`: preço líquido, comissão, imposto, frete, CMV, embalagem, margem sem/com Ads e `acosBreakEvenPct`.
- `total`: receita bruta, deduções por componente (R$ e %), contribuição sem/com Ads e share de lucro.
- `useDebounce` e `usePaginationState` mantêm busca e paginação previsíveis na grade.
- `commit` grava com `data_origin='manual_entry'`; até lá tudo é `estimated` e não aparece em totais oficiais.

---

## 6. Web Workers

`src/workers/analytics.worker.ts` é usado somente para:

- Ordenação/filtragem local de linhas **já agregadas** pelo servidor.
- Simulação What-If (preço, desconto, verba) com `Decimal` em string ou biblioteca decimal — nunca `number` para dinheiro.
- Cálculo de sparklines a partir de séries já retornadas.

```ts
worker.postMessage({ type: 'simulate', payload: { price, cogs, feeRate, units } })
```

**Fora do worker:** agregações financeiras, reconciliação, razões e qualquer escrita. O worker não recebe payload bruto de milhões de linhas; se o volume crescer, a paginação/agregação continua no backend. `@tanstack/react-virtual` virtualiza as linhas já paginadas; não substitui filtro nem paginação do servidor.

---

## 7. SSE no cliente

```ts
const source = new EventSource('/api/v1/events/stream')
source.addEventListener('import.validated', (event) => {
  const data = JSON.parse(event.data)
  setProgress(data)
})
```

- Reconexão automática com `Last-Event-ID`.
- Barra de progresso real durante ETL; sem "carregando" genérico.
- Evento `gold.rebuilt` invalida queries e atualiza `data_as_of`.

---

## 8. Estados visuais obrigatórios

Todo componente de dado trata explicitamente:

| Estado | Comportamento |
|---|---|
| `loading` | Skeleton com rótulo, não zero |
| `empty` | Explica o filtro e oferece limpar |
| `unavailable` | Mostra o campo faltante, nunca `R$ 0,00` |
| `partial` | Exibe valores e selo de cobertura |
| `estimated` | Etiqueta "estimado" visível no valor |
| `stale` | Mostra `data_as_of` em destaque |
| `error` | Mensagem do `detail.message`, botão de retry |
| `permission denied` | Explica escopo sem vazar existência do dado |

---

## 9. Acessibilidade e responsividade

- Navegação por teclado em tabelas e gráficos (`tabIndex`, `onKeyDown`).
- `aria-sort` em cabeçalhos ordenáveis; `role="dialog"` com `aria-modal` em drawers; `Esc` fecha.
- Alternativa tabular para cada gráfico ECharts.
- Contraste mínimo nos tokens; `prefers-reduced-motion`.
- Layout responsivo: filtros colapsam, tabela vira cartões ou scroll horizontal com cabeçalho fixo.

---

## 10. Testes do frontend

- Testes de contrato: Zod rejeita payload incompleto antes do componente.
- Testes de estado: loading, empty, unavailable, partial, estimated, stale, error, denied.
- Teste de drill-down: clique em gráfico atualiza filtro global e recarrega os demais.
- Teste de worker: simulação What-If não altera fatos e marca resultado `estimated`.
- Snapshot visual com data/timezone/locale fixos.
- Playwright: um fluxo por módulo alterado (instalar Playwright quando houver fluxo de interface estável).

```powershell
npm run typecheck
npm run lint
npm run build
```
