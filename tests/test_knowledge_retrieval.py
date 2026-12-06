from fastapi.testclient import TestClient

from backend.app.main import app


def _client() -> TestClient:
    return TestClient(app)


def test_knowledge_query_retrieves_metric_definition_with_catalog_citation() -> None:
    response = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "Como interpretar ACOS e ROAS e suas fórmulas?"},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "grounded"
    assert result["retrieval_method"] == "bm25_catalog"
    assert result["sources"]
    source_ids = {source["source_id"] for source in result["sources"]}
    assert {"metric:acos", "metric:roas"}.issubset(source_ids)
    acos_source = next(source for source in result["sources"] if source["source_id"] == "metric:acos")
    assert acos_source["source_path"].startswith("metrics/metric_catalog.yml#")
    assert "ratio_of_sums" in acos_source["excerpt"]
    assert "não calcula" in result["answer"]


def test_knowledge_query_returns_insufficient_context_for_unknown_topic() -> None:
    response = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "Como calcular o índice lunar de sazonalidade?"},
    )

    assert response.status_code == 200
    result = response.json()
    assert result["status"] == "insufficient_context"
    assert result["sources"] == []
    assert "Não encontrei definição suficiente" in result["answer"]


def test_knowledge_query_rejects_empty_or_oversized_questions() -> None:
    too_short = _client().post("/api/v1/analytics/knowledge/query", json={"question": "  "})
    too_long = _client().post(
        "/api/v1/analytics/knowledge/query",
        json={"question": "x" * 501},
    )

    assert too_short.status_code == 422
    assert too_long.status_code == 422
