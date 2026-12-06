"""Operações do app, sem dependência de servidor web.

Usadas pelo servidor local (main.py, FastAPI) e pela versão que roda no navegador (web.py, Pyodide).
Cada função devolve dados prontos para JSON ou bytes de arquivo; erros saem como ApiError(status, mensagem)."""
from __future__ import annotations

import re
import threading
import uuid
from collections import OrderedDict
from typing import Any

from . import blocks as B
from .clock import hoje
from . import cadastro as CD, central, custo_base as CB, custos, lancamentos as LC, precificacao, tab_campanhas, tab_catalogo, tab_controle, tab_investimento, tab_produtos, tab_resultado, tab_sku
from . import premissas as PM
from . import (tab_coorte_cluster, tab_cruzamento, tab_dados, tab_descritiva, tab_diagnostica, tab_explorar, tab_inicio, tab_oportunidades, tab_preditiva,
               tab_premissas, tab_prescritiva, tab_promocoes, tab_semanal, tab_texto)
from . import ofertas_ads, plano, tab_abc, tab_ads_base, tab_base_custos, tab_estoque, tab_guia, tab_orcamento
from .ctx import Ctx
from .parsers import TYPES
from .store import Store

MAX_MB = 40

# (rótulo, pergunta que a aba responde, grupo, função)
# Sete módulos: cada um reúne as telas de uma decisão. A primeira tela do módulo é a que abre.
MODULOS = [
    ("m_painel", "Painel", "Como está a conta e o que decidir agora", ["inicio", "plano", "controle", "descritiva", "diagnostica", "preditiva", "cruzamento"]),
    ("m_lucro", "Lucro real", "Lucro e margem por produto, preço e promoção", ["sku", "base_custos", "c_preco", "precificacao", "custos", "promocoes"]),
    ("m_fechamento", "Fechamento do mês", "Quanto sobrou no mês e se a meta fecha", ["resultado", "c_resultado"]),
    ("m_abc", "Curva ABC", "Quem faz o faturamento, as unidades e o lucro", ["abc", "produtos", "catalogo", "exploratoria", "coorte", "texto"]),
    ("m_estoque", "Estoque", "Repor, reativar e parar de comprar", ["estoque", "c_estoque", "oportunidades"]),
    ("m_ads", "Ads e orçamento", "Verba por marca e canal, campanhas e ajuste semanal", ["ads_base", "ofertas_ads", "orcamento", "c_ads", "investimento", "campanhas", "semanal", "prescritiva"]),
    ("m_dados", "Dados", "Quais planilhas enviar, premissas e conferência", ["guia", "dados", "premissas", "auditoria"]),
]
_MOD = {t: rotulo for _, rotulo, _, filhos in MODULOS for t in filhos}

TABS = {
    "inicio": ("Resumo", "O resumo da conta e o que decidir agora", lambda c: tab_inicio.build(c)),
    "plano": ("Plano de ação", "Todas as ações das telas num lugar só, com situação, prazo e nota", lambda c: plano.build(c)),
    "controle": ("Controle do período", "Bases do período, resultado, ritmo do mês e campanhas", lambda c: tab_controle.build(c)),
    "descritiva": ("Descritiva", "O que aconteceu", lambda c: tab_descritiva.build(c)),
    "diagnostica": ("Diagnóstica", "Por que aconteceu", lambda c: tab_diagnostica.build(c)),
    "preditiva": ("Preditiva", "O que deve acontecer", lambda c: tab_preditiva.build(c)),
    "cruzamento": ("Cruzamento de bases", "Campanhas × conta × anúncios", lambda c: tab_cruzamento.build(c)),
    "sku": ("Lucro por produto", "Cada produto: custo, margem, Ads e orgânico, e se escalar, reduzir ou corrigir", lambda c: tab_sku.build(c)),
    "base_custos": ("Base de custos", "Custo de cada anúncio a partir do custo de cada produto: o que falta, kits e a planilha para preencher",
                    lambda c: tab_base_custos.build(c)),
    "c_preco": ("Preço e promoção", central.CENTRAIS["c_preco"]["sub"], None),
    "precificacao": ("Precificação", "Calculadora de preço, lucro e margem", lambda c: precificacao.build(c)),
    "custos": ("Custo por código", "Custo, equilíbrio de Ads e investimento por código da tabela de preço", lambda c: custos.build(c)),
    "promocoes": ("Promoções", "Desconto que a margem suporta", lambda c: tab_promocoes.build(c)),
    "resultado": ("Resultado do mês", "Faturamento, custo de venda, lucro antes e depois de Ads, equilíbrio", lambda c: tab_resultado.build(c)),
    "c_resultado": ("Resultado e meta", central.CENTRAIS["c_resultado"]["sub"], None),
    "abc": ("Curva ABC", "Classes A, B e C por faturamento, unidades e lucro", lambda c: tab_abc.build(c)),
    "produtos": ("Funil por anúncio", "Funil de conversão de cada anúncio e onde ganhar", lambda c: tab_produtos.build(c)),
    "catalogo": ("Catálogo e SKUs", "Anúncios e SKUs que não performam, com a oportunidade de cada grupo", lambda c: tab_catalogo.build(c)),
    "exploratoria": ("Exploratória", "Padrões e testes de hipótese", lambda c: tab_explorar.build(c)),
    "coorte": ("Coorte e agrupamento", "Grupos por época e por semelhança", lambda c: tab_coorte_cluster.build(c)),
    "texto": ("Texto e sentimento", "Títulos e opiniões", lambda c: tab_texto.build(c)),
    "estoque": ("Situação do estoque", "Repor, reativar, inativos por falta e estoque parado", lambda c: tab_estoque.build(c)),
    "c_estoque": ("Estoque e catálogo", central.CENTRAIS["c_estoque"]["sub"], None),
    "oportunidades": ("Estoque e canais", "Produtos com estoque: onde acelerar, recuperar ou frear", lambda c: tab_oportunidades.build(c)),
    "ads_base": ("Ads × faturamento", "Gasto, ACOS, TACOS e ROAS por canal, marca e produto, cruzando todas as planilhas", lambda c: tab_ads_base.build(c)),
    "ofertas_ads": ("Ofertas do Mercado Ads", "Campanha sugerida com bônus: vale a pena, com qual ROAS, e o plano com datas até devolver os anúncios",
                    lambda c: ofertas_ads.build(c)),
    "orcamento": ("Orçamento por marca", "Verba de Ads por marca × canal contra o gasto e o faturamento", lambda c: tab_orcamento.build(c)),
    "c_ads": ("Anúncios pagos", central.CENTRAIS["c_ads"]["sub"], None),
    "investimento": ("Investimento", "Para onde vai o dinheiro de Ads, quanto deve render e como mover", lambda c: tab_investimento.build(c)),
    "campanhas": ("Campanhas", "Funil de Ads, matriz de decisão e espaços", lambda c: tab_campanhas.build(c)),
    "semanal": ("Ajuste semanal", "O que mudar nas campanhas esta semana", lambda c: tab_semanal.build(c)),
    "prescritiva": ("Plano e cenários", "Plano e simulador de cenários", lambda c: tab_prescritiva.build(c)),
    "guia": ("Quais planilhas enviar", "Onde exportar cada planilha, com que período e para quê", lambda c: tab_guia.build(c)),
    "dados": ("Enviar planilhas", "Relatórios carregados e atualização", lambda c: tab_dados.build(c)),
    "premissas": ("Premissas", "Custos e regras que você define", lambda c: tab_premissas.build(c)),
    "auditoria": ("Auditoria", "Conferência dos números", lambda c: tab_cruzamento.audit(c)),
}
TABS = {k: (v[0], v[1], _MOD[k], v[2]) for k, v in TABS.items()}
assert set(TABS) == set(_MOD), "toda tela pertence a um módulo"
# abas que usam scikit-learn ou statsmodels (a versão web carrega esses pacotes sob demanda)
TABS_ML = {"preditiva", "coorte", "prescritiva"}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status, self.message = status, message


class Api:
    def __init__(self, store: Store):
        self.store = store
        self._cache: "OrderedDict[tuple, dict]" = OrderedDict()
        self._lock = threading.Lock()

    # ---------------------------------------------------------------- auxiliares
    def ctx(self, de: str | None = None, ate: str | None = None, semana: str | None = None) -> Ctx:
        return Ctx(self.store, None, de, ate, semana=semana)

    def _ver(self) -> tuple:
        s = self.store
        # a data entra na chave: a situação “em dia / desatualizado” muda com o calendário
        return (s.version, s.premissas.version, s.ajustes.version, s.acoes.version, s.vinculos.version, s.elos.version, s.lancamentos.version, s.cadastro.version, s.orcamento.version, s.ofertas.version, hoje().isoformat())

    def clear(self) -> None:
        with self._lock:
            self._cache.clear()

    def state(self) -> dict:
        P = self.ctx().P
        return dict(version=self.store.version, datasets=self.store.info(),
                    tabs=[dict(id=k, label=v[0], sub=v[1], group=v[2]) for k, v in TABS.items()],
                    centrais=[dict(id=k, filhos=v["filhos"]) for k, v in central.CENTRAIS.items()],
                    modulos=[dict(id=i, label=r, sub=su, filhos=f) for i, r, su, f in MODULOS],
                    premissas=dict(margem=P.margem, fonte=P.margem_fonte, marcas=len(P.marcas), incr=P.incr, version=self.store.premissas.version,
                                   informadas=sum(1 for v in P.fonte.values() if v == "informado")))

    # ---------------------------------------------------------------- leitura
    def tab(self, tab: str, de: str | None = None, ate: str | None = None, semana: str | None = None) -> dict:
        if tab not in TABS:
            raise ApiError(404, "Aba inexistente")
        key = (tab, self._ver(), de or "", ate or "", semana or "")
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
        try:
            out = B.clean(central.build(self, tab) if tab in central.CENTRAIS else TABS[tab][3](self.ctx(de, ate, semana)))
        except ApiError:
            raise
        except Exception as e:  # erro de cálculo nunca vira número errado na tela
            raise ApiError(500, f"Falha ao calcular a aba “{TABS[tab][0]}”: {type(e).__name__}: {e}")
        out["state"] = self.state()
        if tab in ("inicio", "plano") and isinstance(out.get("extra"), dict) and out["extra"].get("acoes"):
            plano.registrar(self.store, out["extra"]["acoes"])  # guarda a data em que cada ação apareceu (sem recalcular nada)
        with self._lock:
            self._cache[key] = out
            while len(self._cache) > 60:
                self._cache.popitem(last=False)
        return out

    def cockpit(self) -> dict:
        key = ("__cockpit__", self._ver())
        with self._lock:
            if key in self._cache:
                return self._cache[key]
        c = self.ctx()
        try:
            ac = tab_inicio.acoes(c)
        except Exception:
            ac = None
        out = B.clean(dict(instrumentos=tab_inicio.instrumentos(c, ac)))
        with self._lock:
            self._cache[key] = out
        return out

    def preco_calc(self, p: dict) -> dict:
        try:
            return B.clean(precificacao.calcular(p))
        except Exception as e:
            raise ApiError(400, f"Não consegui calcular: {type(e).__name__}: {e}")

    def preco_busca(self, q: str) -> list:
        return B.clean(precificacao.buscar(self.ctx(), q))

    def custo_calc(self, p: dict) -> dict:
        """Conta de um item: pelo código (EAN, SKU OPECO, SKU da marca) ou com preço e percentuais digitados."""
        ctx = self.ctx()
        try:
            item = None
            if p.get("codigo"):
                hit = next((x for x in custos.buscar(ctx, str(p["codigo"])) if x.get("tipo") == "item"), None)
                if hit is None:
                    raise ApiError(404, "Código não encontrado na tabela de preço carregada")
                item = {k: v for k, v in hit.items() if k not in ("como", "tipo", "anuncio")}
                cod = custos.codigos(ctx).get(item["ean"])
                if cod:
                    item["ads_codigo"] = {k: cod[k] for k in ("n", "inv", "vendas", "cps", "sit")}
            return B.clean(custos.calcular(p, custos.modelo(ctx), item))
        except ApiError:
            raise
        except Exception as e:
            raise ApiError(400, f"Não consegui calcular: {type(e).__name__}: {e}")

    def custo_busca(self, q: str) -> list:
        return B.clean(custos.buscar(self.ctx(), q))

    def invest_sim(self, p: dict) -> dict:
        try:
            return B.clean(tab_investimento.simular_cenario(self.ctx(), {str(k): float(v) for k, v in (p.get("deltas") or {}).items()}))
        except Exception as e:
            raise ApiError(500, f"Falha na simulação do investimento: {type(e).__name__}: {e}")

    def scenario(self, p: dict) -> dict:
        try:
            return B.clean(tab_prescritiva.scenario(self.ctx(p.get("de"), p.get("ate")), p))
        except Exception as e:
            raise ApiError(500, f"Falha no cenário: {type(e).__name__}: {e}")

    # ---------------------------------------------------------------- dados
    def upload(self, content: bytes, filename: str, mode: str = "replace") -> dict:
        if mode not in ("replace", "merge"):
            raise ApiError(400, "Modo inválido")
        if len(content) > MAX_MB * 1024 * 1024:
            raise ApiError(413, f"Arquivo acima de {MAX_MB} MB")
        base = self._base_custos(content, filename or "arquivo.xlsx")
        if base is not None:
            return base
        try:
            ds = self.store.ingest(content, filename or "arquivo.xlsx", mode)
        except Exception as e:
            raise ApiError(400, f"Não consegui ler o arquivo: {e}")
        self.clear()
        m = ds.meta
        return B.clean(dict(ok=True, type=ds.type, label=TYPES[ds.type], rows=len(ds.df), de=m.get("de"), ate=m.get("ate"), file=m.get("file"),
                            merged=bool(m.get("merged")), state=self.state()))

    def _base_custos(self, content: bytes, filename: str) -> dict | None:
        """A base de custos preenchida não é um relatório: grava no cadastro. Devolve None quando o arquivo é outra coisa."""
        from .parsers import read_sheets

        if not filename.lower().endswith((".xlsx", ".xlsm")):
            return None
        try:  # só os nomes das abas: barato, e evita ler duas vezes um relatório grande
            import io

            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(content), read_only=True)
            nomes = set(wb.sheetnames)
            wb.close()
            if not nomes & {CB.ABA_ANUNCIOS, CB.ABA_PRODUTOS}:
                return None
            sheets = read_sheets(content, filename)
        except Exception:
            return None
        if not CB.e_base(sheets):
            return None
        try:
            novo, res = CB.aplicar(sheets, self.store.cadastro.data)
        except ValueError as e:
            raise ApiError(422, f"Base de custos: {e}") from None
        self.store.cadastro.save(novo)
        self.clear()
        def q(n: int, um: str, varios: str) -> str:
            return f"{n} {um if n == 1 else varios}"
        if not res["produtos"] and not res["anuncios"]:
            msg = "Base de custos lida: nada mudou nas colunas amarelas."
        else:
            partes = [q(res["produtos"], "produto", "produtos") + " e " + q(res["anuncios"], "anúncio", "anúncios") + " com alteração"]
            if res["custos"]:
                partes.append(q(res["custos"], "custo novo ou mudado", "custos novos ou mudados"))
            if res["composicoes"]:
                partes.append(q(res["composicoes"], "composição informada", "composições informadas"))
            if res["apagados"]:
                partes.append(q(res["apagados"], "valor apagado", "valores apagados"))
            msg = "Base de custos gravada no cadastro: " + ", ".join(partes) + "."
        if res["erros"]:
            msg += " " + q(len(res["erros"]), "linha com erro ficou de fora", "linhas com erro ficaram de fora") + ": " + "; ".join(res["erros"][:3]) + ("…" if len(res["erros"]) > 3 else "")
        return B.clean(dict(ok=True, type="base_custos", label="Base de custos", rows=res["produtos"] + res["anuncios"], de=None, ate=None, file=filename,
                            merged=False, mensagem=msg, resumo=res, state=self.state()))

    def reset(self, t: str | None = None) -> dict:
        self.store.reset(t)
        self.clear()
        return self.state()

    # ---------------------------------------------------------------- lançamentos do período
    def lancamentos_get(self) -> dict:
        return dict(itens=list(self.store.lancamentos.data), campos=[dict(key=k, label=r, obrigatorio=o, ajuda=a) for k, r, o, a in LC.CAMPOS])

    def lancamentos_put(self, itens: list) -> dict:
        try:
            limpos = LC.normaliza_lista(itens)
        except ValueError as e:
            raise ApiError(422, str(e)) from None
        self.store.lancamentos.save(limpos)
        return self.lancamentos_get()

    # ---------------------------------------------------------------- cadastro de produtos (manual)
    def cadastro_get(self) -> dict:
        return B.clean(tab_sku.cadastro_tela(self.ctx(), self.store.cadastro.data))

    def orcamento_get(self, mes: str | None = None) -> dict:
        return B.clean(tab_orcamento.tela(self.ctx(), mes))

    def orcamento_put(self, body: dict) -> dict:
        try:
            limpo = tab_orcamento.normaliza(body)
        except ValueError as e:
            raise ApiError(422, str(e)) from None
        self.store.orcamento.save(limpo)
        self.clear()
        return self.orcamento_get(body.get("mes"))

    def ofertas_get(self) -> dict:
        return B.clean(ofertas_ads.tela(self.ctx()))

    def ofertas_put(self, body: dict) -> dict:
        try:
            limpo = ofertas_ads.normaliza(body)
        except ValueError as e:
            raise ApiError(422, str(e)) from None
        # campanha de onde cada anúncio sai: guardada na hora de salvar, pelo relatório de anúncios daquele momento
        A = ofertas_ads.anuncios(self.ctx())
        camp = dict(zip(A.idn, A.campanha)) if len(A) else {}
        for o in limpo["ofertas"]:
            for i in o["anuncios"]:
                if not o["origem"].get(i) and camp.get(i):
                    o["origem"][i] = camp[i]
        self.store.ofertas.save(limpo)
        self.clear()
        return self.ofertas_get()

    def avisos(self) -> list:
        key = ("_avisos", self._ver())  # recalcula só quando dados, cadastro, orçamento ou ofertas mudam (ou muda o dia)
        with self._lock:
            if key in self._cache:
                return self._cache[key]
        out = B.clean(ofertas_ads.avisos(self.ctx()))
        with self._lock:
            self._cache[key] = out
        return out

    def cadastro_put(self, body: dict) -> dict:
        try:
            limpo = CD.normaliza(CD.mescla(self.store.cadastro.data, body))  # parte que não veio (ex.: só anúncios) fica como está
        except ValueError as e:
            raise ApiError(422, str(e)) from None
        self.store.cadastro.save(limpo)
        self.clear()
        return self.cadastro_get()

    # ---------------------------------------------------------------- premissas
    def premissas_get(self) -> dict:
        return B.clean(dict(PM.schema(self.ctx().P), saved=self.store.premissas.data))

    def premissas_put(self, values: dict, marcas: dict | None = None, replace: bool = False) -> dict:
        cur = {} if replace else dict(self.store.premissas.data)
        for k, v in (values or {}).items():
            if k not in PM.BY_KEY:
                raise ApiError(400, f"Premissa desconhecida: {k}")
            if v in (None, ""):
                cur.pop(k, None)
            else:
                cur[k] = v
        if marcas or replace:
            m = dict(cur.get("marcas") or {})
            for b, v in (marcas or {}).items():
                if v in (None, ""):
                    m.pop(b, None)
                else:
                    m[b] = v
            cur["marcas"] = m
        self.store.premissas.save(cur)
        self.clear()
        return self.premissas_get()

    # ---------------------------------------------------------------- controle
    def acao_set(self, aid: str, status: str, nota: str | None = None) -> dict:
        if status not in plano.STATUS:
            raise ApiError(400, "Status inválido")
        d = dict(self.store.acoes.data)
        antes = d.get(aid) or {}
        # a data em que a ação apareceu e a nota ficam; reabrir não apaga o histórico
        d[aid] = dict(status=status, em=hoje().isoformat(), nota=(antes.get("nota", "") if nota is None else str(nota)[:300]),
                      criada=antes.get("criada") or antes.get("em") or hoje().isoformat())
        self.store.acoes.save(d)
        self.clear()
        return dict(ok=True)

    def vinculo_set(self, lid: str, codigo: str) -> dict:
        d = dict(self.store.vinculos.data)
        if codigo == "":
            d.pop(lid, None)
        else:
            d[lid] = codigo
        self.store.vinculos.save(d)
        self.clear()
        return d

    def elo_set(self, lid: str, ean: str) -> dict:
        """Liga um anúncio do Mercado Livre (número) a um item da tabela de preço pelo EAN; "-" = não é da tabela; "" desfaz."""
        from . import custos

        d = dict(self.store.elos.data)
        k = custos.idn_ml(lid)
        if not k:
            raise ApiError(400, "Informe o número do anúncio")
        if ean == "":
            d.pop(k, None)
        elif ean == "-" or custos.item_por_ean(self.ctx(), ean) is not None:
            d[k] = ean
        else:
            raise ApiError(400, "Esse EAN não está na tabela de preço carregada")
        self.store.elos.save(d)
        self.clear()
        return d

    def ajustes_get(self) -> list:
        return self.store.ajustes.data

    def ajuste_add(self, a: dict) -> list:
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", str(a.get("data", ""))):
            raise ApiError(400, "Data no formato AAAA-MM-DD")
        if not a.get("camp") or not a.get("acao"):
            raise ApiError(400, "Informe campanha e ajuste")
        e = dict(data=a["data"], camp=str(a["camp"]), acao=str(a["acao"]), detalhe=str(a.get("detalhe", "")), nota=str(a.get("nota", "")), id=uuid.uuid4().hex[:10])
        log = list(self.store.ajustes.data) + [e]
        self.store.ajustes.save(log)
        self.clear()
        return log

    def ajuste_del(self, aid: str) -> list:
        self.store.ajustes.save([e for e in self.store.ajustes.data if e.get("id") != aid])
        self.clear()
        return self.store.ajustes.data

    # ---------------------------------------------------------------- arquivos para baixar
    def export(self, name: str, semana: str | None = None) -> tuple[bytes, str]:
        c = self.ctx(semana=semana)
        if name == "promocoes":
            content, n = tab_promocoes.export_ml(c)
            if not n:
                raise ApiError(409, "Nenhum anúncio com desconto suportado. Informe a margem na aba Premissas.")
            return content, "Recomendacoes_proativas_preenchida.xlsx"
        if name == "promocoes-conferencia":
            return tab_promocoes.export_conferencia(c), "promocoes_conferencia.xlsx"
        if name == "custos":
            return tab_promocoes.modelo_custos(c), "modelo_custos_por_anuncio.xlsx"
        if name == "base_custos":
            return CB.planilha(c), f"base_de_custos_{hoje().strftime('%Y-%m-%d')}.xlsx"
        if name == "semanal":
            if self.store.get("campanhas") is None:
                raise ApiError(409, "Sem relatório de campanhas")
            return tab_semanal.export_xlsx(c), f"ads_plano_semana_{semana or 'ultima'}.xlsx"
        raise ApiError(404, "Arquivo inexistente")

    # ---------------------------------------------------------------- persistência da versão web
    def estado_json(self) -> dict[str, Any]:
        s = self.store
        return dict(premissas=s.premissas.data, ajustes=s.ajustes.data, acoes=s.acoes.data, vinculos=s.vinculos.data, elos=s.elos.data,
                    cadastro=s.cadastro.data, orcamento=s.orcamento.data, ofertas=s.ofertas.data, lancamentos=s.lancamentos.data)

    def estado_restaurar(self, e: dict) -> None:
        s = self.store
        for k in ("premissas", "ajustes", "acoes", "vinculos", "elos", "cadastro", "orcamento", "ofertas", "lancamentos"):
            if k in e and e[k] is not None:
                getattr(s, k).save(e[k])
        self.clear()
