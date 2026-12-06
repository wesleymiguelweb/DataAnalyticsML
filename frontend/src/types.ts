export type Fmt =
  | "brl" | "brls" | "int" | "num" | "num2" | "pct" | "pct0" | "pct2" | "pcts" | "x" | "p" | "tag" | "text" | "dyn" | "date";

/** De onde vem um número: o relatório, o período que ele cobre e se foi lido, calculado, estimado por modelo ou informado por você. */
export interface OrigemFonte { tipo: string; rotulo: string; arquivo: string | null; de: string | null; ate: string | null; exemplo: boolean; dias: number | null; falta?: boolean }
export interface Origem {
  natureza: "medido" | "calculado" | "estimado" | "premissa"; natureza_texto: string; formula: string; nota?: string | null;
  fontes: OrigemFonte[]; periodo: string | null; curto: string;
}
export interface Kpi {
  label: string; value: number | string | null; fmt: Fmt; note?: string | null; delta?: number | null; tone?: string | null;
  spark?: (number | null)[] | null; link?: string | null; curto?: string | null; origem?: Origem | null; intervalo?: [number, number] | null;
}
export interface Column { key: string; label: string; fmt: Fmt; align?: string | null; /** 1 = fica visível em tela estreita; 3 = sai primeiro */ prio?: number }
export type Row = Record<string, unknown>;

export interface Series { key: string; label: string; fmt?: Fmt; kind?: "bar" | "line"; axis?: "left" | "right"; color?: string; dashed?: boolean; thin?: boolean }
export interface Ref { y: number; label: string; axis?: "left" | "right" }

export interface KpisBlock { type: "kpis"; items: Kpi[]; origem?: Origem | null }
export interface TextBlock { type: "text"; tone: "info" | "warn" | "alto" | "ok"; title?: string | null; body: string; origem?: Origem | null }
export interface TableBlock { type: "table"; title?: string | null; columns: Column[]; rows: Row[]; note?: string | null; pageSize: number; sort?: string | null; desc: boolean; origem?: Origem | null }
export interface ChartBlock {
  type: "chart"; title: string; kind: "bar" | "hbar" | "line" | "combo" | "scatter" | "area";
  data: Row[]; x: string; series: Series[]; note?: string | null; xfmt: Fmt; refs: Ref[]; height: number;
  stacked: boolean; yfmt?: Fmt | null; y2fmt?: Fmt | null; colorKey?: string | null; origem?: Origem | null;
  ymin?: number | null; ymax?: number | null;
}
export interface HeatmapBlock { type: "heatmap"; title: string; rows: string[]; cols: string[]; values: (number | null)[][]; fmt: Fmt; diverging: boolean; note?: string | null }
export interface ExplainBlock { type: "explain"; tone: "info" | "warn" | "alto" | "ok"; title: string; aconteceu: string; importa: string; fazer: string[] }
export type Block = KpisBlock | TextBlock | TableBlock | ChartBlock | HeatmapBlock | ExplainBlock;

/** Aviso que pede ação: aparece em popup ao abrir o app (ver ofertas_ads.avisos). */
export interface Aviso {
  id: string; nivel: "critico" | "atencao" | "info"; titulo: string; aconteceu: string; importa: string; fazer: string[]; link: string; quando: string;
}

export interface Oferta {
  id?: string; nome: string; nome_ml: string; marca: string; anuncios: string[]; origem?: Record<string, string>;
  inicio: string; fim: string; roas_sugerido: number | string | null; orcamento_dia: number | string | null; bonus: number | string | null;
  roas_alvo: number | string | null; roas_usado: number | string | null; custo_pct: number | string | null;
  bonus_regra: "pode" | "nao_pode" | "nao_sei"; status: "avaliando" | "ativa" | "encerrada" | "recusada"; devolvido: boolean;
}
export interface OfertaAnuncio { idn: string; titulo: string; campanha: string; marca: string; gasto: number; rec: number; vendas: number; roas: number | null; obj: number | null; status_camp: string }
export interface OfertasResp { ofertas: Oferta[]; anuncios: OfertaAnuncio[]; marcas: string[]; razao: { med: number; lo: number; hi: number; n: number }; hoje: string }

export interface Section { id: string; title: string; subtitle?: string | null; blocks: Block[] }

export interface DatasetInfo {
  type: string; label: string; loaded: boolean; file: string | null; de: string | null; ate: string | null;
  rows: number; origem: string | null; em: string | null;
}
export interface TabInfo { id: string; label: string; sub: string; group: string }
export interface PremissasResumo { margem: number | null; fonte: string; marcas: number; incr: number; version: number; informadas: number }
export interface CentralInfo { id: string; filhos: string[] }
export interface ModuloInfo { id: string; label: string; sub: string; filhos: string[] }
export interface AppState { version: number; datasets: DatasetInfo[]; tabs: TabInfo[]; premissas: PremissasResumo; centrais?: CentralInfo[]; modulos?: ModuloInfo[] }
export interface Ajuste { id: string; data: string; camp: string; acao: string; detalhe?: string; nota?: string; status?: string }
export type Horizonte = "dia" | "semana" | "mes";
export type AcaoStatus = "a fazer" | "em andamento" | "feito" | "ignorado";
export interface Acao {
  id: string; area: string; tipo: string; titulo: string; porque: string; valor: number | null; vtipo: string; link: string; status: AcaoStatus; em?: string | null; hz?: Horizonte;
  /** data em que a ação apareceu, prazo (criada + horizonte) e se passou do prazo sem terminar */
  criada?: string; prazo?: string; atrasada?: boolean; nota?: string; prio?: number;
}
export interface Pendente { id: string; titulo: string; rec: number; sug: string | null; sug_desc: string | null; nota: number }
export interface ProdutoErp { codigo: string; desc: string; codigos: string }
export interface PrecoDefaults {
  tipo: "classico" | "premium"; comissao_classico: number; comissao_premium: number; regime: string; imposto_pct: number; envio: number; embalagem: number;
  outros_pct: number; ads_pct: number; margem_alvo_pct: number; margem_min_pct: number; fontes: Record<string, string | null>; aviso_ads?: string | null;
  ads_modo: "aporte" | "percentual"; aporte_pct: number | null; fonte_aporte: string; roas: number | null; fonte_roas: string; incr_pct: number; roas_marca: Record<string, number>;
}
export interface PrecoAds {
  modo: "aporte" | "percentual"; aporte: number | null; roas: number | null; pct_efetivo: number; custo_unit: number; lucro_organico: number; lucro_via_ads: number | null;
  margem_via_ads: number | null; roas_margem_min: number | null; incr: number; valor_incremental: number | null; preco_minimo_via_ads: number | null;
}
export interface PrecoLinha { fator?: number; desconto?: number; preco: number; lucro: number; margem: number | null; cruza?: boolean; vendas_para_empatar?: number | null }
export interface PrecoResult {
  ok: boolean; avisos: string[]; preco?: number; preco_efetivo?: number; tipo?: string; partes?: Record<string, number>; lucro?: number; margem?: number;
  roi?: number | null; markup?: number | null; repasse?: number; lucro_antes_ads?: number; roas_equilibrio?: number | null; preco_minimo?: number | null;
  preco_alvo?: number | null; preco_margem_min?: number | null; margem_alvo?: number; margem_min?: number; desconto_max?: number; classico?: { comissao: number; lucro: number; margem: number };
  premium?: { comissao: number; lucro: number; margem: number }; preco_premium_mesmo_lucro?: number | null; escada?: PrecoLinha[]; descontos?: PrecoLinha[]; ads?: PrecoAds;
  status?: "prejuizo" | "abaixo" | "ok" | "otimo";
}
export interface AdsDoAnuncio {
  id: string; camp: string; inv: number; cli: number; vendas: number; rec: number; cvr: number | null; cpc: number | null; roas: number | null; roas_esp: number | null;
  roas_p10: number | null; roas_p90: number | null; margem_min: number | null; seg: string; n_camp: number; atip: boolean; de: string; ate: string;
}
export interface AnuncioBusca { id: string; titulo: string; marca: string; status: string; preco: number | null; preco_atual: number | null; custo: number | null; vendas: number; conv: number | null; ads?: AdsDoAnuncio | null }
export interface AdsM { imp: number; cli: number; vendas: number; inv: number; rec: number; ctr: number | null; cvr: number | null; cpc: number | null; roas: number | null; acos: number | null; ticket: number | null; roas_limpo?: number | null; rec_atip?: number }
export interface Espaco extends AdsM { pagina: string; espaco: string; share_inv?: number | null; share_rec?: number | null; share_imp?: number | null; share_cli?: number | null }
export interface Campanha extends AdsM {
  camp: string; grupo: string; curva: string | null; status: string; obj: number; orc: number; uso_orc: number | null; be: number | null; margem_gerada: number | null;
  share_inv: number | null; share_rec: number | null; acao: string; nivel: string; diag: { s: string; t: string; nivel: string }[];
  anterior: { inv: number; rec: number; vendas: number; roas_limpo: number | null; ctr: number | null; cvr: number | null } | null;
  serie: { de: string; inv: number; roas: number | null }[]; espacos: Espaco[];
}
export interface CampanhasData {
  janela: { de: string; ate: string; semanas: number; prev_de: string | null; prev_ate: string | null; prev_semanas: number; opcoes: { n: number; de: string; ate: string; tudo?: boolean }[] };
  funil: { atual: AdsM; anterior: AdsM | null }; be: number | null; ref_roas: number | null; ref_tipo: string; ref_inv: number; incr: number;
  conta: { meses: { k: string; mes: string; vis: number; int_uni: number; vendas: number; comp: number; uni: number; rec: number; conv: number | null }[]; intencao_quebra: string | null; intencao_quebra_label: string | null } | null;
  aporte: { k: string; mes: string; rec_conta: number; rec_ads: number; rec_org: number; share: number | null; inv: number; tacos: number | null; dias: number; dias_mes: number; aprox: boolean }[];
  campanhas: Campanha[]; grupos: { grupo: string; n: number; inv: number; rec: number; vendas: number; roas: number | null; roas_limpo: number | null; share_inv: number | null; anterior: { inv: number; rec: number; roas: number | null } | null }[];
  espacos: Espaco[]; semanas: { de: string; ate: string; inv: number; rec: number; vendas: number; roas: number | null; janela: boolean }[];
  painel: { gap_inv: number | null; inv_p: number; rec_p: number | null; roas_p: number | null } | null; aporte_premissa: number | null; alertas: { nivel: string; t: string; d: string }[];
}
export interface LinhaCusto { key: string; label: string; como?: "pct" | "venda"; valor: number | null; entrada: number | null; fonte?: string | null; obrigatorio: boolean; base?: string }
export interface MesResultado {
  k: string; mes: string; uni: number; ads_fonte: string | null; rec_ads: number | null; share_ads: number | null; fat: number; canc: number; liq: number; vendas: number;
  linhas: LinhaCusto[]; custos: number; completo: boolean; faltam: string[]; direta: boolean; mc: number; mc_pct: number | null; ads: number | null; tacos: number | null;
  rap: number | null; rap_pct: number | null; fixos: number | null; rop: number | null; custo_venda: number | null; custo_produto_max?: number | null;
  eq?: { margem: number; roas: number | null; tacos_max: number; incr: number; fat: number; ads_consome: number | null; seguranca: number | null };
}
export interface ResultadoData { mes: string; meses: MesResultado[]; atual: MesResultado; anterior: MesResultado | null; meta: number | null; modo: string; incr: number; opcoes: { k: string; mes: string }[] }
export interface Anuncio {
  id: string; titulo: string; marca: string; status: string; vis: number; comp: number; vendas: number; uni: number; rec: number; conv: number | null; lo: number; hi: number;
  ticket: number | null; seg: string; seg_nome: string; acao: string; nivel: string; potencial: number; preco: number | null; faixa: string | null; ref: number | null; vis_ref: number;
  qual: string; exp: string; flags: string[]; share_rec: number | null;
}
export interface ProdutosData {
  de: string; ate: string; tot: { vis: number; comp: number; vendas: number; uni: number; rec: number; conv: number | null; conv_comp: number | null; ticket: number | null; uni_por_venda: number | null };
  ref: number; vis_ref: number; min_vis: number; poucos: number; faixas: { faixa: string; nome: string; n: number; vis: number; vendas: number; conv: number | null; vis_ref: number | null }[];
  anuncios: Anuncio[]; segmentos: { seg: string; nome: string; acao: string; nivel: string; n: number; vis: number; rec: number; potencial: number; share_vis: number | null }[];
  oportunidades: Anuncio[]; conc: { n50: number; n80: number; top10: number | null; com_venda: number; total: number; sem_visita: number };
  marcas: { marca: string; n: number; vis: number; vendas: number; rec: number; conv: number | null; share_rec: number | null }[];
}
export interface Faixa { p10: number; p50: number; p90: number }
export interface InvSeg { seg: string; nome: string; acao: string; nivel: string; n: number; inv: number; rec: number; cli: number; share_inv: number | null; share_rec: number | null; custo_decidir: number | null; rec_esp: number }
export interface InvCamp {
  camp: string; grupo: string; curva: string | null; status: string; obj: number; orc: number; uso_orc: number | null; n_ads: number; n_ads_total: number; inv: number; rec: number; vendas: number; cli: number; imp: number;
  share_inv: number | null; share_rec: number | null; roas: number | null; roas_dir: number | null; ind: number | null; roas_lo: number | null; roas_mid: number | null; roas_hi: number | null;
  roas_fut: number | null; fut_lo: number | null; fut_hi: number | null; cvr: number | null; cpc: number | null; ctr: number | null; ticket: number | null;
  f_cvr: number | null; f_ticket: number | null; f_cpc: number | null; alavanca: string | null; alavanca_problema: boolean; margem_min: number | null; be: number | null; abaixo: boolean;
  n_zero: number; inv_zero: number; n_abaixo: number; inv_abaixo: number; n_duvida: number; inv_duvida: number; max_semana: number; inv_4s: number; inv_ult: number; teto: number | null;
  ativa: boolean; sazonal: boolean; roas_fut_inv: number;
}
export interface InvAnuncio {
  id: string; idn: string; titulo: string; marca: string; camp: string; status: string; n_camp: number; imp: number; cli: number; inv: number; rec: number; rec_d: number; rec_i: number;
  vd: number; vi: number; vendas: number; cpc: number | null; ctr: number | null; cvr: number | null; ticket: number | null; roas: number | null; roas_dir: number | null; ind: number | null;
  roas_p10: number | null; roas_p50: number | null; roas_p90: number | null; roas_esp: number | null; cvr_post: number | null; p0: number | null; margem_min: number | null; seg: string;
  cli_prova: number | null; cli_faltam: number | null; custo_decidir: number | null; rec_esp: number | null; atip: boolean; certeza_abaixo: boolean; be: number | null;
  vis: number | null; rec_tot: number | null; dep: number | null;
}
export interface InvCenarioCamp { camp: string; grupo: string; inv: number; rec: number; roas_lo: number | null; roas_mid: number | null; roas_hi: number | null; roas_fut: number | null; teto: number | null; ativa: boolean; uso_orc: number | null; lever_sobe: string; lever_desce: string }
export interface InvEfeito { d_inv: number; d_rec: Faixa; p_rec_pos: number; d_lucro?: Faixa; p_lucro_pos?: number }
export interface InvDados {
  origens: Record<"anuncios" | "segmentos" | "campanhas" | "equilibrio" | "simulacao" | "candidatos" | "assistidas" | "modelo", Origem>;
  janela: { de: string; ate: string; dias: number; ant: unknown; opcoes: { de: string; ate: string; dias: number }[] };
  conta: AdsM & { ind: number | null; roas_dir: number | null; vd: number; vi: number; rec_d: number; rec_i: number; n_gasto: number; n_total: number; n_venda: number; dias: number; rec_esp: number; roas_esp: number; rec_atip: number; roas_lo: number | null; roas_hi: number | null };
  margem: { valor: number | null; fonte: string; be: number | null; incr: number; nota: string; marcas: number };
  segmentos: InvSeg[];
  equilibrio: { margem: number; be: number; n_esp: number; inv_esp: number; share_esp: number | null; rec_esp: number; n_prov: number; inv_prov: number; share_prov: number | null }[];
  pareto: { pontos: { pct_ads: number; inv: number; rec: number }[]; n: number; n80_inv: number; n80_rec: number };
  poucas_vendas: { n_poucas: number; inv_poucas: number; rec_poucas: number; share_rec: number | null; share_inv: number | null; n_atip: number; rec_atip: number };
  campanhas: InvCamp[]; grupos: { grupo: string; n: number; inv: number; rec: number; vendas: number; roas: number | null; share_inv: number | null; share_rec: number | null }[];
  anuncios: InvAnuncio[];
  elasticidade: { b: number; b_lo: number; b_hi: number; b_bruto: number; se: number; n: number; camps: number; nivel: number; satura: boolean; escala: boolean } | null;
  cenario: InvCenarioCamp[]; mu_roas: number | null;
  sugestao: { moves: { camp: string; tipo: "tirar" | "pôr"; valor: number; delta: number; roas: number | null; lever: string }[]; deltas: Record<string, number>; valor: number; efeito: InvEfeito; efeito_pess: InvEfeito; inv_dia: number } | null;
  candidatos: { id: string; titulo: string; marca: string; vis: number; vendas: number; rec: number; conv: number | null; ticket: number | null; cpc_ref: number | null; roas_p10: number | null; roas_p50: number | null; roas_p90: number | null; roas_esp: number | null; be: number | null; margem_min: number | null; cli_teste: number; custo_teste: number; rec_teste: number; camp_sug: string | null }[];
  assistidas: {
    de: string; ate: string; dias: number; vendas: number; rec: number; vendas_dir: number; rec_dir: number; vendas_ass: number; rec_ass: number; share_ass: number | null;
    rec_familia: number; vendas_familia: number; share_familia: number | null; pares_familia: { pat: string; ven: string; vendas: number; rec: number }[];
    por_camp: { camp: string; vendas: number; rec: number; rec_dir: number; rec_ass: number; share_ass: number | null }[];
    pontes: { id: string; titulo: string; camp: string; vendas: number; rec: number; destinos: number }[];
    destinos: { id: string; titulo: string; vendas: number; rec: number; fontes: number }[];
    carregam: { id: string; titulo: string; rec: number; rec_ass: number; vendas: number }[];
  } | null;
  modelo: { prior_cvr: number; kappa: number; teto_ticket: number; n_testes: number; zero_obs: number; zero_esp: number; calibracao: { faixas: { faixa: string; n: number; cli: number; vendas: number; esp_vendas: number; rec: number; esp_rec: number }[]; vendas: number; esp_vendas: number; rec: number; esp_rec: number } };
}
export interface InvSimulacao {
  ok: boolean; motivo?: string; d_inv: number; d_rec: Faixa; p_rec_pos: number; d_lucro?: Faixa; p_lucro_pos?: number; pess: InvEfeito;
  inv0: number; inv1: number; inv_dia0: number; inv_dia1: number; rec0: number; dias: number; fora_da_faixa: { camp: string; gasto: number; teto: number }[];
}
export interface TabExtra {
  inv_dados?: InvDados;
  resultado?: ResultadoData;
  prod_dados?: ProdutosData;
  camp_dados?: CampanhasData;
  defaults?: PrecoDefaults;
  semanas?: { de: string; label: string }[]; semana?: string; campanhas?: string[]; ajustes?: Ajuste[];
  central?: CentralDados; centrais?: CentralResumo[];
  exportavel?: number; total?: number; acoes?: Acao[]; pendentes?: Pendente[]; produtos?: ProdutoErp[]; vinculos?: Record<string, string>;
  custos?: CustosExtra;
  mes?: string; meses?: string[];
  download?: string; base?: { anuncios: BaseCustoAnuncio[]; produtos: BaseCustoProduto[] };
}

/** Custo por código: a tabela de preço, o equilíbrio de Ads de cada item e como as bases se ligam. */
export interface CustoModelo {
  tabela: boolean; pcts: Record<string, number> | null; A: number | null; tipo: "classico" | "premium"; com: { classico: number; premium: number };
  ml: number; outros: number; prov: number; parcela: number; conv_min: number; div: number; fontes: Record<string, string | null>; provisorio: string[];
  ads_venda: number | null; ads_venda_fonte: string | null; cpc_ref: number | null; conv_ref: number | null; cliques_min: number | null; fmin: number | null; fmax: number | null;
}
export interface CustoItem {
  ean: string; desc: string; sku_opeco: string; S: number; T: number; liq: number; eq: number; teto: number;
  n: number; inv: number; vendas: number; rec: number; cps: number | null; sit: string | null;
}
export interface CustoNo { id: string; rotulo: string; chave: string; carregado: boolean; linhas: number; arquivo: string | null }
export interface CustoAresta {
  de: string; para: string; chave: string; num: number | null; den: number | null; pct: number | null; dinheiro: number | null; inv_den: number | null; pct_inv: number | null;
  obs: string; estado: "ok" | "parcial" | "baixo" | "manual" | "falta base";
}
export interface CustoElo { idn: string; titulo: string; ean: string; desc: string }
export interface CustoSugestao { ean: string; desc: string; T: number; nota: number }
export interface CustoPendente { idn: string; id: string; titulo: string; inv: number; vendas: number; preco: number | null; sug: CustoSugestao[] }
export interface CustosExtra {
  tem_tabela: boolean; resumo: { texto: string; tom: "alto" | "info" } | null; modelo: CustoModelo; itens: CustoItem[]; relacoes: { nodes: CustoNo[]; edges: CustoAresta[] }; elos: CustoElo[]; pendentes: CustoPendente[];
  ads_ref: { ok: boolean; campanhas: string[]; inv: number; vendas: number; cliques: number; cps: number | null; cpc: number | null; conv: number | null; lo: number | null; hi: number | null; n: number } | null;
}
export interface CustoLinha { k: string; rotulo: string; pct: number; valor: number }
export interface CustoResultado {
  ok: boolean; avisos: string[]; S?: number; T?: number; A?: number; tipo?: "classico" | "premium"; comissao?: number; ml?: number; outros?: number; prov?: number;
  parcela?: number; conv_min?: number; fontes?: Record<string, string>; linhas?: CustoLinha[]; total_pct?: number; total_rs?: number; liquido?: number; liquido_pct?: number;
  canal?: { repasse: number; reserva: number; comissao_rs: number; ml: number; outros: number };
  equilibrio?: number; acos_eq?: number; roas_eq?: number | null; cpc_eq_min?: number; cpc_eq_ref?: number | null; teto?: number; acos_obj?: number; roas_obj?: number | null;
  ads?: { valor: number | null; sobra: number | null; situacao: string; tom: string; acos: number | null; referencia: boolean };
  preco_zero?: { valor: number | null; texto: string }; cliques_teste?: number | null; provisorio?: string[];
  item?: { ean: string; sku_opeco: string; sku_marca: string; ean_marca: string; variacao: string; desc: string; S: number; T: number; liquido_planilha: number | null } | null;
  liquido_planilha?: number | null;
}
export interface CustoBusca {
  tipo: "item" | "anuncio"; como: string; ean?: string; sku_opeco?: string; sku_marca?: string; desc?: string; S?: number; T?: number;
  anuncio?: { id: string; idn: string; titulo: string; sku?: string; status?: string; inv?: number; vendas?: number; rec?: number; cli?: number; preco?: number | null; metodo?: string; sugestoes?: CustoSugestao[] };
}
/** Uma etapa da decisão: situação, causa, projeção ou ação, com a leitura em uma linha (manchete) e o caminho para o detalhe. */
export interface CentralEtapa {
  id: "situacao" | "causa" | "projecao" | "acao"; n: number; rotulo: string; pergunta: string; manchete: string; tom: "ok" | "atencao" | "falta";
  detalhes: { rotulo: string; tab: string; ancora: string | null }[];
}
export interface CentralDados { id: string; rotulo: string; decisao: string; etapas: CentralEtapa[]; acoes: Acao[]; pre: { txt: string; tab: string; rotulo: string }[]; filhos: string[] }
export interface CentralResumo { id: string; rotulo: string; sub: string; abertas: number; maior_valor: number | null; vtipo: string | null; urgentes: number }
export interface TabResponse { sections: Section[]; state: AppState; extra?: TabExtra }

export interface PremField {
  key: string; group: string; kind: "pct" | "brl" | "int" | "select" | "date"; label: string; help?: string | null; options?: [string, string][] | null;
  default: number | string | null; default_label?: string | null; when?: string | null; affects: string[]; value: number | string | null; fonte: string;
}
export interface PremSchema {
  groups: { id: string; label: string; help: string }[]; fields: PremField[]; marcas: string[]; marcas_valores: Record<string, number>;
  margem: number | null; margem_fonte: string; margem_nota: string; avisos: string[]; medidas: Record<string, number | string>; saved: Record<string, unknown>;
}
export interface ScenarioResponse { sections: Section[] }

export interface LancamentoCampo { key: string; label: string; obrigatorio: boolean; ajuda: string }
export interface Lancamento {
  nome: string; de: string; ate: string;
  vendas: number | null; tarifas: number | null; fretes: number | null; full: number | null; devolucoes: number | null; outras: number | null;
  ads_gasto: number | null; ads_receita: number | null; imposto: number | null; custo_produto: number | null;
}
export interface LancamentosResp { itens: Lancamento[]; campos: LancamentoCampo[] }

/** Cadastro de produtos (EAN): o que você informa quando os relatórios não trazem. Valores em texto na tela; número só ao salvar. */
export interface CadastroProduto {
  ean: string; titulo: string; anuncios: number; vendas: number; uni: number; rec: number;
  tipo: string; codigo_erp: string; custo_unitario: number | null; frete_venda: number | null; embalagem_venda: number | null;
  codigo_erp_base: string; marca: string; marca_app: string; marca_origem: string;
}
export interface CadastroAnuncio { idn: string; titulo: string; vendas: number; rec: number; situacao: string; ean_informado: string }
export interface CadastroResp {
  produtos: CadastroProduto[]; sem_ean: CadastroAnuncio[]; campos: { key: string; label: string; ajuda: string }[];
  tipo_padrao: string; total: number; com_custo: number; com_tipo: number; sem_ean_n: number;
  com_venda: number; com_custo_venda: number; rec_custo_pct: number | null; sem_marca: number; marcas_orcamento: string[];
}
export interface CadastroEnvio {
  produtos?: Record<string, unknown>[]; anuncios_ean?: Record<string, string>;
  /** só os campos enviados dos EANs enviados */
  produtos_parcial?: Record<string, unknown>[];
  /** registro inteiro de cada anúncio enviado (composição, custo por unidade, embalagem, observação); vazio apaga */
  anuncios_parcial?: Record<string, Record<string, unknown>>;
}

/** Base de custos: o que a tela deixa editar sem baixar a planilha. */
export interface BaseCustoAnuncio { idn: string; titulo: string; rec: number | null; comp: string; comp_fonte: string; custo: number | null; fonte: string; comp_inf: string; custo_inf: number | null; emb_inf: number | null; obs: string }
export interface BaseCustoProduto { ean: string; descricao: string; marca: string; rec_sem: number | null; rec: number | null; custo: number | null; fonte: string; sugestao: number | null; custo_inf: number | null }

/** Orçamento de Ads por marca × canal (valores em R$/mês). */
export type OrcGrade = Record<string, Record<string, number>>;
export interface OrcamentoResp {
  mes: string; canais: string[]; marcas: { nome: string; fornecedores: string[] }[];
  meses: Record<string, { orcamento: OrcGrade; gasto: OrcGrade; receita_ads?: OrcGrade }>; media_informada: OrcGrade; exemplo: boolean; meses_salvos: string[];
  custo_pct: Record<string, number>; margem_min_pct: number | null;
}
export type OrcamentoEnvio = Omit<OrcamentoResp, "exemplo" | "meses_salvos">;
