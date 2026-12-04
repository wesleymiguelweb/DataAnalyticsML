import { useEffect, useRef, useState } from "react";

const TERMOS: [string, string][] = [
  ["Central de decisão", "Uma tela por decisão (Anúncios pagos, Preço e promoção, Estoque e catálogo, Resultado e meta). Cada uma segue as mesmas quatro etapas: Situação, Causa, Projeção e Ação."],
  ["Selo da etapa", "● Em ordem: nada pede ação. ▲ Pede atenção: há um achado que passou no teste (na etapa Ação, pede decisão). ■ Falta informação: falta um dado ou a margem para concluir. Sempre símbolo e texto, nunca só cor."],
  ["Faturamento bruto", "Vendas brutas do relatório do Mercado Livre: preço × unidades, antes de qualquer custo."],
  ["Custo de venda", "O que sai de cada pedido para vender: tarifa do Mercado Livre, impostos, frete, embalagem e custo do produto. Sem Ads."],
  ["Margem de contribuição", "O que sobra do faturamento depois do custo de venda, antes de Ads e dos custos fixos."],
  ["Resultado após Ads", "Margem de contribuição menos o investimento em Ads. Antes dos custos fixos do mês."],
  ["Ponto de equilíbrio", "Faturamento a partir do qual a margem paga o Ads e os custos fixos. Abaixo dele, a conta perde dinheiro."],
  ["ROAS", "Receita atribuída a Ads ÷ investimento. ROAS 10x: cada R$ 1 em Ads trouxe R$ 10 em vendas atribuídas."],
  ["ROAS de equilíbrio", "ROAS em que o Ads consome toda a margem da venda. Abaixo dele, cada venda via Ads dá prejuízo."],
  ["ROAS sem atípicos", "ROAS sem pedidos de valor muito acima do normal, que inflam o resultado de uma semana."],
  ["ACOS", "Investimento ÷ receita atribuída a Ads. É o inverso do ROAS. ACOS 6%: de cada R$ 100 que os anúncios venderam, R$ 6 foram gastos neles."],
  ["TACOS", "Investimento em Ads ÷ venda bruta total, nos mesmos dias, com e sem anúncio. TACOS 3%: de cada R$ 100 vendidos, R$ 3 foram para Ads. A mesma conta em todas as telas; o topo diz de que meses é o número."],
  ["ROAS objetivo", "O ROAS que você pede ao Mercado Ads ao configurar a campanha. Ele usa esse valor para decidir o lance, mas não garante o resultado: na sua conta, o ROAS real costuma ficar abaixo do objetivo. A tela Ofertas do Mercado Ads mostra quanto."],
  ["ROAS de empate", "1 ÷ (sobra da venda − custo do produto). Ex.: de cada R$ 100 vendidos sobram R$ 55 depois de tarifa, frete e imposto; o produto custa R$ 40; restam R$ 15 para o anúncio. Gastar R$ 15 para vender R$ 100 é ROAS 6,7x: abaixo disso, a venda por anúncio dá prejuízo."],
  ["Oferta do Mercado Ads", "Campanha pronta que o Mercado Ads sugere, com anúncios escolhidos, ROAS, orçamento e um bônus até uma data. Ela tira os anúncios das campanhas onde estão. Registre em Ads e orçamento › Ofertas do Mercado Ads para o app dizer se vale e avisar quando devolver os anúncios."],
  ["Avisos", "O sino no topo junta o que pede ação: oferta para decidir ou devolver, ROAS real abaixo do alvo, marca gastando acima da verba, relatório velho. Os urgentes aparecem em popup uma vez por dia."],
  ["Aporte da publicidade", "Parte das vendas dos anúncios em campanha que veio de Ads, segundo o Mercado Ads."],
  ["Incrementalidade", "Parte das vendas atribuídas a Ads que não aconteceria sem o anúncio. O Mercado Livre supõe 100%; o app usa 70%, com faixa de 50% a 90%, até um teste de pausa medir."],
  ["Faixa de incrementalidade", "O app só manda reduzir quando o Ads dá prejuízo mesmo com 90% de venda nova, e só manda escalar quando dá lucro mesmo com 50%. No meio, mantém."],
  ["Verba mínima", "Preço por venda ÷ ROAS de equilíbrio: quanto gastar para esperar uma venda que pague o Ads. Produto sem venda abaixo disso fica em “Observar Ads”, não em “Reduzir”."],
  ["Base de custos", "Custo de 1 unidade de cada produto (EAN) e do que cada anúncio é feito. O custo do anúncio é a soma de custo × quantidade dos produtos dele."],
  ["Composição", "Do que um anúncio é feito: EAN × quantidade. Kit de 2 unidades = EAN x2. O app lê a composição nos pedidos do ERP casados com as vendas do ML."],
  ["Plano de ação", "Todas as ações das telas numa lista só, com situação (a fazer, em andamento, feito, ignorado), data em que apareceu, prazo e nota."],
  ["CTR", "Cliques ÷ impressões: quanto o anúncio patrocinado chama atenção."],
  ["Conversão", "Vendas ÷ visitas únicas: quanto o anúncio convence quem entrou."],
  ["Visitas únicas", "Pessoas diferentes que abriram o anúncio no período."],
  ["CPC", "Custo por clique: investimento ÷ cliques. É o que o leilão do Mercado Ads cobra por visita ao anúncio."],
  ["Conversão do clique (CVR)", "Vendas ÷ cliques em anúncios patrocinados. Diferente da conversão da conta, que divide por visitas únicas."],
  ["ROAS = conversão × ticket ÷ CPC", "O ROAS tem três alavancas: quanto o clique converte, quanto cada venda vale e quanto o clique custa. A aba Investimento mostra qual separa cada campanha da média."],
  ["Retorno esperado (faixa de 80%)", "ROAS que o anúncio deve render no futuro, corrigido pela sorte: quem vendeu pouco volta para a média da sua campanha. A faixa diz onde ele deve ficar em 8 de cada 10 casos."],
  ["Margem mínima", "1 ÷ ROAS esperado. É a margem do produto abaixo da qual o Ads gasta mais do que a venda deixa."],
  ["Sem venda comprovada", "Anúncio que gastou, não vendeu e cuja ausência de venda tem menos de 5% de chance de ser acaso. Sem venda e com poucos cliques não é prova de nada."],
  ["Venda direta, indireta e assistida", "Direta: vendeu o anúncio em que a pessoa clicou. Indireta: ela comprou outro anúncio seu depois do clique. Assistida é a parte indireta da receita."],
  ["Elasticidade do gasto", "Quanto a receita varia quando o gasto varia. 1,0: dobrar o gasto dobra a receita. Abaixo de 1: o último real rende menos que o primeiro."],
  ["Tabela de preço (S e preço final)", "S é o “varejo pretendido” da tabela do fornecedor. Os percentuais (impostos, operação, marketplaces, contribuição, frete, embalagem) incidem sobre S e o que sobra paga o produto. O preço final do anúncio é S + o acréscimo que o canal repassa (R$ 12)."],
  ["Equilíbrio de Ads por venda", "Quanto o canal sustenta de Ads em cada venda: repasse do canal + reserva da tabela para o ML − comissão sobre o preço final − frete e custo fixo do ML. Acima disso a venda via Ads custa mais do que o repasse cobre. Não é a margem real."],
  ["Objetivo de Ads", "Parte do equilíbrio que o app trata como alvo (50% por padrão), para sobrar folga. Dentro do objetivo: o custo de Ads por venda está abaixo dele."],
  ["Provisório", "O equilíbrio usa valores padrão (tipo de anúncio, comissão, custo do ML, provisão da tabela) até você informar os seus em Premissas. Cada número mostra se vem da tabela, do que você digitou, de medida nos relatórios ou do padrão."],
  ["Anúncio ligado a um item", "Anúncio cujo SKU é um código da tabela (EAN, SKU OPECO) ou que você ligou à mão. Só ele tem o custo de Ads do próprio código; os demais usam o preço médio, se couber na faixa da tabela."],
  ["Medido, calculado, estimado, premissa", "Medido: lido do relatório. Calculado: conta feita sobre o medido. Estimado: resultado de modelo estatístico, sempre com faixa. Premissa: valor que você informou."],
  ["Curva A, B, C", "Classificação por receita: A são os poucos produtos que fazem a maior parte das vendas."],
];

export default function Glossario() {
  const [aberto, setAberto] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", esc); };
  }, [aberto]);
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setAberto(!aberto)} aria-expanded={aberto} aria-controls="glossario"
        className="rounded-md border border-deck-line bg-deck-tile px-3 py-[9px] text-xs font-semibold text-deck-ink hover:border-deck-soft/50">
        O que significa?
      </button>
      {aberto && (
        <div id="glossario" role="dialog" aria-label="Glossário" className="absolute right-0 z-40 mt-2 max-h-[70vh] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-line bg-panel p-4 text-ink shadow-xl">
          <div className="mb-2 font-display text-lg font-bold">Glossário</div>
          <dl className="space-y-2.5 text-sm">
            {TERMOS.map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="text-ink-soft">{d}</dd></div>)}
          </dl>
        </div>
      )}
    </div>
  );
}
