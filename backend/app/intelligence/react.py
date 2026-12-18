"""Orquestração no estilo ReAct, determinística e auditável.

O raciocínio é explícito e limitado: um plano de ferramentas allowlisted é
executado passo a passo, cada observação vira evidência, e a resposta final só
pode citar valores presentes nessas evidências. O raciocinador determinístico é
o padrão offline; um adaptador de LLM pode ser plugado depois, mas continua
obrigado a devolver chamadas de ferramenta e a citar evidências.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Literal

from backend.app.analytics.base_inventory import inventory_lines
from backend.app.intelligence.agents import ROLES, AgentRoleSpec
from backend.app.intelligence.contracts import (
    AgentAnswer,
    AskRequest,
    Evidence,
    RunStatus,
    TraceStep,
)
from backend.app.intelligence.memory import MemoryStore
from backend.app.intelligence.skills import Skill, get_skill
from backend.app.intelligence.tools import (
    ToolArgumentError,
    ToolContext,
    ToolObservation,
    build_registry,
    metric_catalog,
)

Intent = Literal["definition", "coverage", "forecast", "ads", "overview"]
DecisionKind = Literal["tool", "final"]
_SCOPE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$")
_HORIZON = re.compile(r"(\d{1,2})\s*dias?")

_METRIC_ALIASES: tuple[tuple[str, str], ...] = (
    ("acos", "acos"),
    ("tacos", "tacos"),
    ("roas", "roas"),
    ("margem", "contribution_margin_after_ads"),
    ("faturamento", "gross_item_sales"),
    ("pedidos", "order_count"),
    ("ticket", "average_item_price"),
    ("preco medio", "average_item_price"),
)


def _normalize(text: str) -> str:
    decomposed = unicodedata.normalize("NFKD", text.lower())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


# "o que é ACOS?" e "o que são…" pedem definição; "o que exportar?" não ("o que e" solto pegava a palavra seguinte).
_DEFINITION = re.compile(r"\bo que (?:e|sao|significa|entra)\b")
_COVERAGE_TERMS = (
    "cobertura", "qualidade", "lacuna", "faltando", "frescor", "atualizado", "ate quando",
    # o que tem na base: relatórios do Mercado Livre publicados e de que períodos (ferramenta base_inventory)
    "quais periodos", "que periodos", "periodos publicados", "periodos importados", "o que tem na base",
    "o que foi importado", "o que foi publicado", "importado por ultimo", "publicado por ultimo", "ultima importacao",
    "falta exportar", "o que exportar", "qual relatorio exportar", "quais relatorios", "quais planilhas",
    "planilhas publicadas", "relatorios publicados", "bases publicadas", "inventario",
)
# "tem vendas de setembro?", "existe Ads de outubro?": pergunta se a base cobre um mês.
_HAS_MONTH = re.compile(
    r"\b(?:tem|existe|existem|ha)\b.*\b(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|"
    r"novembro|dezembro)\b"
)


def detect_intent(question: str) -> Intent:
    text = _normalize(question)
    if _DEFINITION.search(text) or any(term in text for term in ("significa", "formula", "definicao", "como calcula")):
        return "definition"
    if any(term in text for term in ("previs", "proje", "forecast", "vai vender", "proximos dias")):
        return "forecast"
    if any(term in text for term in _COVERAGE_TERMS) or _HAS_MONTH.search(text):
        return "coverage"
    if any(
        term in text
        for term in ("acos", "tacos", "roas", "ads", "anuncio", "campanha", "prejuizo", "rentabilidade", "margem")
    ):
        return "ads"
    return "overview"


def detect_metric(question: str) -> str | None:
    text = _normalize(question)
    for alias, metric_id in _METRIC_ALIASES:
        if alias in text:
            return metric_id
    return None


def _forecast_metric(question: str) -> str:
    text = _normalize(question)
    if any(term in text for term in ("gasto", "investimento", "ads")):
        return "ads_spend"
    if any(term in text for term in ("receita", "faturamento", "vendas")):
        return "net_revenue"
    return "units_sold"


def _horizon(question: str) -> int:
    match = _HORIZON.search(_normalize(question))
    if match is None:
        return 7
    return max(1, min(30, int(match.group(1))))


@dataclass(frozen=True)
class Decision:
    kind: DecisionKind
    rationale: str
    tool: str | None = None
    arguments: dict[str, Any] = field(default_factory=dict)


class DeterministicReasoner:
    """Plano fixo por intenção; sem LLM, sem custo e reprodutível em testes."""

    def __init__(self, question: str, role: AgentRoleSpec) -> None:
        self.question = question
        self.role = role
        self.intent = detect_intent(question)
        self._plan = self._build_plan()
        self._cursor = 0

    def _build_plan(self) -> list[Decision]:
        allowed = set(self.role.allowed_tools)
        metric_id = detect_metric(self.question)
        text = _normalize(self.question)
        plan: list[Decision] = []

        if self.intent == "definition":
            plan.append(
                Decision(
                    kind="tool",
                    tool="knowledge_search",
                    arguments={"query": self.question[:500], "top_k": 3},
                    rationale="Buscar definição nos catálogos aprovados, sem calcular.",
                )
            )
            if metric_id:
                plan.append(
                    Decision(
                        kind="tool",
                        tool="metric_definition",
                        arguments={"metric_id": metric_id},
                        rationale="Confirmar fórmula, unidade e política de nulos no catálogo.",
                    )
                )
        else:
            if self.intent == "coverage":
                plan.append(
                    Decision(
                        kind="tool",
                        tool="base_inventory",
                        arguments={},
                        rationale="Listar os relatórios do Mercado Livre publicados, com períodos e lacunas.",
                    )
                )
            dataset = "product_ads" if self.intent == "ads" else "all"
            plan.append(
                Decision(
                    kind="tool",
                    tool="data_coverage",
                    arguments={"dataset": dataset},
                    rationale="Confirmar cobertura e datas antes de concluir.",
                )
            )
            if self.intent == "coverage":
                pass
            elif self.intent == "forecast":
                plan.append(
                    Decision(
                        kind="tool",
                        tool="forecast",
                        arguments={
                            "metric": _forecast_metric(self.question),
                            "horizon": _horizon(self.question),
                            "grain": "account",
                        },
                        rationale="Executar previsão allowlisted com validação temporal.",
                    )
                )
            elif self.intent == "ads":
                plan.append(
                    Decision(
                        kind="tool",
                        tool="cockpit_summary",
                        arguments={"granularity": "month" if "mensal" in text else "week"},
                        rationale="Ler KPIs agregados de vendas e Ads.",
                    )
                )
                plan.append(
                    Decision(
                        kind="tool",
                        tool="ads_profitability",
                        arguments={"limit": 10},
                        rationale="Separar anúncios rentáveis, em prejuízo e indeterminados.",
                    )
                )
            else:
                plan.append(
                    Decision(
                        kind="tool",
                        tool="cockpit_summary",
                        arguments={"granularity": "month" if "mensal" in text else "week"},
                        rationale="Ler KPIs, série e destaques do cockpit.",
                    )
                )
        return [decision for decision in plan if decision.tool in allowed]

    def next_decision(self) -> Decision:
        while self._cursor < len(self._plan):
            decision = self._plan[self._cursor]
            self._cursor += 1
            return decision
        return Decision(kind="final", rationale="Plano concluído; compor resposta apenas com evidências.")


@dataclass
class _RunState:
    observations: list[tuple[str, ToolObservation]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def first(self, tool: str) -> ToolObservation | None:
        for name, observation in self.observations:
            if name == tool:
                return observation
        return None


def _json_safe(value: Any) -> Any:
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, Mapping):
        return {str(key): _json_safe(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    return value


def _status(state: _RunState) -> RunStatus:
    if not state.observations:
        return "unavailable"
    statuses = [observation.status for _, observation in state.observations]
    if all(status == "unavailable" for status in statuses):
        return "unavailable"
    if any(status != "ok" for status in statuses) or state.warnings:
        return "partial"
    return "ok"


def _warning_text(observation: ToolObservation) -> list[str]:
    return [str(item) for item in observation.warnings if item]


def _compose_definition(state: _RunState) -> str:
    parts: list[str] = []
    definition = state.first("metric_definition")
    if definition and definition.status == "ok":
        data = definition.data
        parts.append(
            f"{data.get('name_pt') or data.get('metric_id')}: {data.get('description') or ''} "
            f"Unidade: {data.get('unit')}; agregação: {data.get('aggregation')}; "
            f"grãos válidos: {', '.join(data.get('valid_grains') or []) or 'não declarados'}. "
            f"Política de nulos: {data.get('null_policy') or 'não declarada'}."
        )
        calculation = data.get("calculation")
        if calculation:
            parts.append(f"Cálculo declarado no catálogo: {calculation}.")
    knowledge = state.first("knowledge_search")
    if knowledge and knowledge.status == "ok":
        answer = (knowledge.data or {}).get("answer")
        if answer:
            parts.append(str(answer))
    if not parts:
        parts.append(
            "Não encontrei definição suficiente nos catálogos aprovados. "
            "Não vou inferir fórmula nem calcular valor sem fonte."
        )
    return "\n\n".join(parts)


def _compose_coverage(state: _RunState) -> str:
    inventory = state.first("base_inventory")
    if inventory is not None and (inventory.data or {}).get("sources"):
        # O inventário é a leitura de negócio da cobertura: relatório por relatório, com períodos e lacunas.
        return "\n".join(inventory_lines(inventory.data))
    coverage = state.first("data_coverage")
    if coverage is None:
        return "Cobertura não consultada."
    blocks = (coverage.data or {}).get("datasets") or []
    lines = ["Cobertura dos fatos processados no escopo:"]
    for block in blocks:
        lines.append(
            f"- {block.get('dataset')}: {block.get('row_count')} linha(s), "
            f"{block.get('date_min') or 'sem data'} a {block.get('date_max') or 'sem data'}, "
            f"status {block.get('status')}."
        )
    if not any(int(block.get("row_count") or 0) > 0 for block in blocks):
        lines.append("Não há fatos suficientes; os indicadores ficam unavailable, não zero.")
    lines.append("Cobertura descreve presença e intervalo, não prova reconciliação.")
    return "\n".join(lines)


def _compose_forecast(state: _RunState) -> str:
    forecast = state.first("forecast")
    if forecast is None:
        return (
            "O papel atual não pode executar previsão. Use o papel `previsao` "
            "para rodar o motor com validação temporal."
        )
    if forecast.status == "unavailable":
        return forecast.summary
    data = forecast.data
    points = data.get("forecast") or []
    lines = [
        f"{data.get('label')} ({data.get('unit')}), moeda {data.get('currency_code') or 'não declarada'}."
    ]
    for point in points[:3]:
        lines.append(
            f"- {point.get('date')}: {point.get('value')} "
            f"(intervalo {point.get('lower')} a {point.get('upper')})."
        )
    model = data.get("model") or {}
    lines.append(
        f"Modelo {model.get('label')}; MAE {model.get('mae')}; "
        f"MAPE {model.get('mape_percent')}%; skill {data.get('skill')}; "
        f"supera baseline: {data.get('beats_naive')}."
    )
    lines.append("Previsão é cenário com incerteza, não garantia nem meta.")
    return "\n".join(lines)


def _compose_ads(state: _RunState) -> str:
    cockpit = state.first("cockpit_summary")
    profit = state.first("ads_profitability")
    if cockpit is None and profit is None:
        coverage = state.first("data_coverage")
        if coverage is not None and coverage.status != "unavailable":
            return (
                "Há cobertura de dados, mas o papel atual não pode ler cockpit/rentabilidade "
                "de Ads. Use o papel `diagnostico_ads`."
            )
        return "Sem dados suficientes de vendas/Ads para diagnosticar o período."
    if (cockpit is None or cockpit.status == "unavailable") and (
        profit is None or profit.status == "unavailable"
    ):
        return "Sem dados suficientes de vendas/Ads para diagnosticar o período."
    lines: list[str] = []
    if cockpit and cockpit.status != "unavailable":
        kpis = (cockpit.data or {}).get("kpis") or {}
        currency = (cockpit.data or {}).get("currency_code") or ""
        lines.append(
            f"Gasto em Ads: {_text(kpis.get('spend'))} {currency}; "
            f"receita atribuída: {_text(kpis.get('attributed_revenue'))}; "
            f"ACOS: {_text(kpis.get('acos_percent'))}%; ROAS: {_text(kpis.get('roas'))}; "
            f"TACOS: {_text(kpis.get('tacos_percent'))}%."
        )
    if profit and profit.status != "unavailable":
        data = profit.data
        counts = data.get("counts") or {}
        lines.append(
            f"{data.get('ad_count')} anúncio(s): {counts.get('profitable')} rentável(is), "
            f"{counts.get('loss')} em prejuízo, {counts.get('indeterminate')} indeterminado(s)."
        )
        for item in (data.get("items") or [])[:5]:
            status = item.get("status")
            if status == "loss":
                lines.append(
                    f"- {item.get('ad_id')}: prejuízo; gasto {item.get('spend')}, "
                    f"contribuição pós-Ads {item.get('order_contribution_after_ads')}, "
                    f"ACOS {item.get('acos_percent')}%."
                )
            elif status == "indeterminate":
                lines.append(
                    f"- {item.get('ad_id')}: indeterminado (faltam custos ou vínculo); "
                    f"gasto {item.get('spend')}, ACOS {item.get('acos_percent')}%."
                )
        recommendations = (data.get("allocation_recommendations") or [])[:3]
        if recommendations:
            actions = ", ".join(
                f"{item.get('action')} {item.get('ad_id')} ({item.get('suggested_shift')})"
                for item in recommendations
            )
            lines.append(f"Simulação de remanejo (não executa): {actions}.")
    lines.append("Atribuição de Ads não é incremento causal; sem custos, a margem fica indeterminada.")
    return "\n".join(lines)


def _compose_overview(state: _RunState) -> str:
    cockpit = state.first("cockpit_summary")
    if cockpit is None or cockpit.status == "unavailable":
        coverage = state.first("data_coverage")
        if coverage is not None:
            return (
                "Não há fatos processados suficientes para um resumo financeiro. "
                + coverage.summary
                + " Nenhum valor foi preenchido com zero."
            )
        return "Sem dados processados para responder."
    data = cockpit.data
    kpis = data.get("kpis") or {}
    currency = data.get("currency_code") or ""
    lines = [
        (
            f"Receita atribuída a Ads: {_text(kpis.get('attributed_revenue'))} {currency}; "
            f"gasto em Ads: {_text(kpis.get('spend'))}; ACOS: {_text(kpis.get('acos_percent'))}%; "
            f"TACOS: {_text(kpis.get('tacos_percent'))}%."
        ),
        (
            f"Receita orgânica residual: {_text(kpis.get('organic_revenue'))}; "
            f"participação orgânica: {_text(kpis.get('organic_share_percent'))}%."
        ),
    ]
    series = data.get("series") or []
    if series:
        last = series[-1]
        lines.append(
            f"Último período ({last.get('period_start')} a {last.get('period_end')}): "
            f"receita atribuída {_text(last.get('attributed_revenue'))}, "
            f"gasto {_text(last.get('spend'))}, ACOS {_text(last.get('acos_percent'))}%."
        )
    for highlight in (data.get("highlights") or [])[:4]:
        title = highlight.get("title")
        observation = highlight.get("observation")
        if title:
            lines.append(f"- {title}: {observation or 'sem detalhe'}.")
    if kpis.get("tacos_percent") is None:
        lines.append("TACOS indisponível: falta receita total do perfil no mesmo período/moeda.")
    return "\n".join(lines)


def _text(value: Any) -> str:
    return "indisponível" if value is None else str(value)


def _compose(intent: Intent, state: _RunState) -> str:
    if intent == "definition":
        return _compose_definition(state)
    if intent == "coverage":
        return _compose_coverage(state)
    if intent == "forecast":
        return _compose_forecast(state)
    if intent == "ads":
        return _compose_ads(state)
    return _compose_overview(state)


def _coverage_label(intent: Intent, status: RunStatus, state: _RunState) -> str:
    if intent == "definition":
        return "not_applicable"
    if status == "unavailable":
        return "unavailable"
    for _, observation in state.observations:
        candidate = observation.data.get("coverage_status") or observation.data.get("coverage")
        if isinstance(candidate, str) and candidate:
            return candidate
    return "partial_actual"


def _data_as_of(state: _RunState) -> str | None:
    values = [
        str(observation.data.get("data_as_of"))
        for _, observation in state.observations
        if observation.data.get("data_as_of")
    ]
    return max(values) if values else None


def _validate_scope(value: str, field: str) -> str:
    text = str(value or "").strip()
    if _SCOPE.fullmatch(text) is None:
        raise ValueError(f"{field} inválido.")
    return text


def run_agent(
    request: AskRequest,
    *,
    store: Any,
    memory: MemoryStore | None = None,
) -> AgentAnswer:
    """Executa o ciclo ReAct determinístico e devolve resposta com evidências."""
    workspace_id = _validate_scope(request.workspace_id, "workspace_id")
    profile_id = _validate_scope(request.profile_id, "profile_id")
    role = ROLES[request.role]
    try:
        skill: Skill | None = get_skill(role.skill_id)
    except (KeyError, OSError, ValueError):
        skill = None

    reasoner = DeterministicReasoner(request.question, role)
    context = ToolContext(
        store=store,
        workspace_id=workspace_id,
        profile_id=profile_id,
        date_from=request.date_from.isoformat() if request.date_from else None,
        date_to=request.date_to.isoformat() if request.date_to else None,
        currency=request.currency,
    )
    registry = build_registry()
    state = _RunState()
    evidence: list[Evidence] = []
    trace: list[TraceStep] = []

    for step_index in range(role.max_steps):
        decision = reasoner.next_decision()
        if decision.kind == "final":
            break
        tool_name = decision.tool or ""
        spec = registry.get(tool_name)
        if spec is None or tool_name not in role.allowed_tools:
            state.warnings.append(f"Ferramenta '{tool_name}' não permitida para o papel {role.role_id}.")
            continue
        try:
            observation = spec.handler(context, decision.arguments)
        except (ToolArgumentError, ValueError) as exc:
            observation = ToolObservation(
                status="unavailable",
                summary=f"Ferramenta recusou os argumentos: {exc}",
                data={},
                source="allowlist",
            )
            state.warnings.append(observation.summary)
        evidence_id = f"EV-{len(evidence) + 1}"
        evidence.append(
            Evidence(
                evidence_id=evidence_id,
                tool=tool_name,
                status=observation.status,
                summary=observation.summary,
                source=observation.source,
                data=_json_safe(observation.data),
            )
        )
        state.observations.append((tool_name, observation))
        state.warnings.extend(_warning_text(observation))
        trace.append(
            TraceStep(
                index=step_index + 1,
                rationale=decision.rationale,
                tool=tool_name,
                arguments=_json_safe(decision.arguments),
                observation_status=observation.status,
                observation_summary=observation.summary,
            )
        )
    else:
        state.warnings.append("Limite de passos atingido antes de concluir o plano.")

    status = _status(state)
    answer_text = _compose(reasoner.intent, state)
    if skill is not None and reasoner.intent == "ads":
        answer_text += f"\n\nSkill aplicada: {skill.name}."
    warnings = list(dict.fromkeys(state.warnings))
    calculated_at = datetime.now(UTC).isoformat()
    run_id = uuid.uuid4().hex
    answer = AgentAnswer(
        run_id=run_id,
        status=status,
        role=request.role,
        question=request.question,
        answer=answer_text,
        workspace_id=workspace_id,
        profile_id=profile_id,
        evidence=evidence,
        trace=trace,
        warnings=warnings,
        coverage=_coverage_label(reasoner.intent, status, state),
        data_as_of=_data_as_of(state),
        calculated_at=calculated_at,
        metric_catalog_version=str(metric_catalog().get("catalog_version") or "unknown"),
    )

    if memory is not None and request.persist_memory:
        try:
            answer.memory_ref = memory.append(
                run_id=run_id,
                workspace_id=workspace_id,
                profile_id=profile_id,
                question=request.question,
                answer=answer_text,
                role=request.role,
                status=status,
                coverage=answer.coverage,
                evidence_tools=[item.tool for item in evidence],
                evidence_ids=[item.evidence_id for item in evidence],
                created_at=datetime.fromisoformat(calculated_at),
            )
        except (OSError, ValueError) as exc:
            answer.warnings.append(f"Memória não persistida: {exc}")
    return answer
