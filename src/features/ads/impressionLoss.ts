/**
 * Leitura determinística de LISB/LISAR inspirada na central de ajuda da AdMan.
 * Quanto menor, melhor; o ideal é 0%. Nenhuma recomendação é executada: a
 * interpretação apenas orienta a decisão humana com as métricas de margem.
 */

export type LossTone = 'neutral' | 'positive' | 'warning' | 'negative'

export type ImpressionLossReading = {
  tone: LossTone
  label: string
  detail: string
}

const asNumber = (value: string | number | null | undefined): number | null => {
  if (value == null) return null
  const parsed = Number(String(value).replace(',', '.'))
  return Number.isFinite(parsed) ? parsed : null
}

export function readImpressionLoss(
  lisb: string | number | null | undefined,
  lisar: string | number | null | undefined,
  acos?: string | number | null,
  breakEven?: string | number | null,
): ImpressionLossReading {
  const b = asNumber(lisb)
  const r = asNumber(lisar)
  if (b == null && r == null) {
    return { tone: 'neutral', label: 'Sem leitura', detail: 'A fonte não informou perda de impressão.' }
  }

  const budget = b ?? 0
  const rank = r ?? 0
  const a = asNumber(acos)
  const be = asNumber(breakEven)
  const withinMargin = a == null || be == null || a <= be

  if (budget >= 15 && rank >= 15) {
    return {
      tone: 'warning',
      label: 'Orçamento e rank',
      detail: 'Há perda por verba e por posição. Ajuste orçamento e lance, mas apenas se margem e ACOS permitirem.',
    }
  }
  if (budget >= 15) {
    return withinMargin
      ? { tone: 'positive', label: 'Elevar verba', detail: 'LISB alto com ACOS dentro do break-even: verba pode estar reprimindo vendas lucrativas.' }
      : { tone: 'negative', label: 'Corrigir margem', detail: 'LISB alto, mas o ACOS está acima do break-even. Aumentar verba agravaria o prejuízo.' }
  }
  if (rank >= 40) {
    return withinMargin
      ? { tone: 'positive', label: 'Subir lance', detail: 'LISAR alto com folga de margem: há espaço para melhorar posição no leilão.' }
      : { tone: 'negative', label: 'Ajustar anúncio', detail: 'LISAR alto e ACOS acima do break-even: melhore preço, frete ou conversão antes de subir lance.' }
  }
  if (budget < 15 && rank < 15) {
    return { tone: 'positive', label: 'Sem perda relevante', detail: 'LISB e LISAR próximos de zero; não há oportunidade de exposição reprimida.' }
  }
  return { tone: 'neutral', label: 'Monitorar', detail: 'Perda moderada. Compare com ROAS, ACOS e TACOS antes de qualquer ajuste.' }
}
