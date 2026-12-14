"""Laboratório SQL: só SELECT, só tabelas de análise, sem arquivo/extensão, com limites de linhas e tempo.
Linhas sintéticas; nenhuma chamada ao banco operacional."""

from __future__ import annotations

import pytest

from backend.app.analytics import lab_sql, lab_tables


def sale(day: str, order: str, amount: str, *, quantity: str = "1", status: str = "entregue", sku: str = "S1",
         ad: bool = False) -> dict:
    return {"order_date": day, "order_id": order, "sku": sku, "listing_id": "MLB1", "product_name": "Produto",
            "status_group": status, "quantity": quantity, "line_amount": amount, "sale_fee": "1.10", "shipping_cost": "2.00",
            "refund_amount": "0", "bonus_amount": "0", "ml_total": "5.00", "ad_sale": ad, "listing_type": "premium"}


SALES = [
    sale("2026-12-01", "A", "0.10"), sale("2026-12-02", "B", "0.20"), sale("2026-12-08", "C", "100.00", quantity="2", ad=True),
    sale("2026-12-09", "D", "50.00", status="cancelada", sku="S2"),
]


@pytest.fixture
def db() -> lab_sql.LabDatabase:
    return lab_sql.LabDatabase({"vendas_itens": SALES}, data_version="v1")


def test_runs_a_select_and_keeps_money_exact(db: lab_sql.LabDatabase) -> None:
    result = db.query("SELECT sum(valor_linha) AS bruto, count(*) AS itens, count(DISTINCT pedido) AS pedidos FROM vendas_itens")
    assert [c["name"] for c in result["columns"]] == ["bruto", "itens", "pedidos"]
    assert result["rows"] == [["150.30", 4, 4]]  # 0,10 + 0,20 + 100 + 50: decimal, sem 150.30000000000001
    assert [c["kind"] for c in result["columns"]] == ["number", "number", "number"]
    assert result["truncated"] is False and result["total_rows"] == 1


def test_week_and_month_columns_come_with_the_daily_tables(db: lab_sql.LabDatabase) -> None:
    rows = db.query("SELECT semana, mes, sum(valor_linha) v FROM vendas_itens GROUP BY ALL ORDER BY semana")["rows"]
    assert rows == [["2026-11-30", "2026-12-01", "0.30"], ["2026-12-07", "2026-12-01", "150.00"]]  # semana começa na segunda
    kinds = {c["name"]: c["kind"] for c in db.query("SELECT data, semana, valor_linha, status FROM vendas_itens LIMIT 1")["columns"]}
    assert kinds == {"data": "date", "semana": "date", "valor_linha": "number", "status": "text"}


def test_boolean_and_missing_values(db: lab_sql.LabDatabase) -> None:
    rows = db.query("SELECT venda_por_ads, count(*) FROM vendas_itens GROUP BY 1 ORDER BY 1")["rows"]
    assert rows == [[False, 3], [True, 1]]
    result = lab_sql.LabDatabase({"vendas_itens": [{**sale("2026-12-01", "A", "1"), "sale_fee": None}]}, data_version="v").query(
        "SELECT tarifa_venda FROM vendas_itens")
    assert result["rows"] == [[None]]  # ausente continua ausente, não vira 0


@pytest.mark.parametrize("sql", [
    "INSERT INTO vendas_itens VALUES (1)", "CREATE TABLE x AS SELECT 1", "DROP TABLE vendas_itens", "DELETE FROM vendas_itens",
    "UPDATE vendas_itens SET sku = 'x'", "ATTACH '/tmp/x.db' AS x", "COPY vendas_itens TO '/tmp/o.csv'", "PRAGMA database_list",
    "SET threads = 8", "INSTALL httpfs", "LOAD httpfs", "EXPLAIN SELECT 1", "SHOW TABLES", "SHOW ALL TABLES",
    "CALL pragma_version()", "EXPORT DATABASE '/tmp/x'", "CREATE VIEW v AS SELECT 1", "VACUUM",
])
def test_anything_but_select_is_refused(db: lab_sql.LabDatabase, sql: str) -> None:
    with pytest.raises(lab_sql.LabSqlError, match="SELECT"):
        db.query(sql)


def test_one_statement_at_a_time_but_semicolons_inside_text_are_fine(db: lab_sql.LabDatabase) -> None:
    with pytest.raises(lab_sql.LabSqlError, match="uma consulta por vez"):
        db.query("SELECT 1; SELECT 2")
    assert db.query("SELECT 'a;b' AS t;")["rows"] == [["a;b"]]


@pytest.mark.parametrize("sql", [
    "SELECT * FROM read_csv('/etc/hostname')", "SELECT * FROM read_text('/etc/hostname')", "SELECT * FROM glob('/etc/*')",
    "SELECT * FROM read_parquet('x.parquet')", "SELECT * FROM duckdb_tables()", "SELECT * FROM duckdb_settings()",
    "SELECT * FROM pragma_database_list()", "SELECT current_setting('home_directory')", "SELECT * FROM query_table('vendas_itens')",
    "SELECT * FROM query('select 1')", "SELECT * FROM sniff_csv('/etc/hostname')",
    "DESCRIBE SELECT * FROM read_csv('/etc/hostname')", "SUMMARIZE SELECT * FROM read_csv('/etc/hostname')",
])
def test_file_and_system_functions_are_refused(db: lab_sql.LabDatabase, sql: str) -> None:
    with pytest.raises(lab_sql.LabSqlError, match=r"não é permitida|não existe|SELECT"):
        db.query(sql)


@pytest.mark.parametrize("sql", [
    "SELECT * FROM information_schema.tables", "SELECT * FROM sqlite_master", "SELECT * FROM pg_catalog.pg_tables",
    "SELECT * FROM other.vendas_itens", "SELECT * FROM vendas_itens a, nao_existe b",
    "SUMMARIZE sqlite_master", "DESCRIBE information_schema.tables",
])
def test_only_analysis_tables_can_be_read(db: lab_sql.LabDatabase, sql: str) -> None:
    with pytest.raises(lab_sql.LabSqlError):
        db.query(sql)


def test_the_message_lists_the_available_tables(db: lab_sql.LabDatabase) -> None:
    with pytest.raises(lab_sql.LabSqlError) as error:
        db.query("SELECT * FROM vendas")
    assert "vendas_itens" in str(error.value) and "negocio_mes" in str(error.value)


def test_python_variables_are_not_visible_to_the_sql(db: lab_sql.LabDatabase) -> None:
    leaked = [1, 2, 3]  # noqa: F841 - o DuckDB tenta resolver nomes de variáveis Python; aqui precisa falhar
    with pytest.raises(lab_sql.LabSqlError):
        db.query("SELECT * FROM leaked")


@pytest.mark.parametrize("sql", [
    "WITH s AS (SELECT sku, sum(valor_linha) v FROM vendas_itens GROUP BY sku) SELECT * FROM s ORDER BY sku",
    "SELECT a.sku, b.pedido FROM vendas_itens a JOIN vendas_itens b ON a.pedido = b.pedido",
    "SELECT pedido, sum(valor_linha) OVER (ORDER BY data) acumulado FROM vendas_itens",
    "SELECT * FROM vendas_itens WHERE valor_linha > (SELECT avg(valor_linha) FROM vendas_itens)",
    "SELECT * FROM (VALUES (1, 'a')) t(x, y)", "SELECT unnest([1, 2, 3]) AS n", "SELECT * FROM range(3)",
    "SELECT pedido FROM vendas_itens QUALIFY row_number() OVER (ORDER BY valor_linha DESC) <= 2",
    "SELECT regr_slope(valor_linha, quantidade), corr(valor_linha, quantidade), quantile_cont(valor_linha, 0.5) FROM vendas_itens",
    "SELECT strftime(data, '%Y-%m') m, dayname(data) d FROM vendas_itens",
    "SELECT * FROM main.vendas_itens", "SELECT * FROM memory.main.vendas_itens", "FROM vendas_itens SELECT sku", "SELECT sku FROM vendas_itens USING SAMPLE 2 ROWS",
    "SELECT sku FROM vendas_itens UNION ALL SELECT 'x'", "SUMMARIZE vendas_itens", "DESCRIBE vendas_itens", "SELECT * FROM vendas_itens a LEFT JOIN negocio_mes n ON n.mes = a.mes",
])
def test_ordinary_analytic_sql_works(db: lab_sql.LabDatabase, sql: str) -> None:
    assert db.query(sql)["columns"]


def test_rows_are_capped_and_the_total_is_reported() -> None:
    many = lab_sql.LabDatabase({"vendas_itens": [sale("2026-12-01", str(i), "1") for i in range(30)]}, data_version="v")
    result = many.query("SELECT pedido FROM vendas_itens", limit=10)
    assert len(result["rows"]) == 10 and result["truncated"] is True and result["total_rows"] == 30
    assert many.query("SELECT pedido FROM vendas_itens", limit=30)["truncated"] is False


def test_a_runaway_query_is_interrupted(db: lab_sql.LabDatabase) -> None:
    with pytest.raises(lab_sql.LabSqlError, match="interrompida"):
        db.query("SELECT sum(hash(a.range + b.range)) FROM range(100000) a, range(100000) b", timeout=0.5)


def test_user_errors_come_back_in_plain_language(db: lab_sql.LabDatabase) -> None:
    with pytest.raises(lab_sql.LabSqlError, match="Erro no SQL"):
        db.query("SELEC 1")
    with pytest.raises(lab_sql.LabSqlError, match="coluna_que_nao_existe"):
        db.query("SELECT coluna_que_nao_existe FROM vendas_itens")
    with pytest.raises(lab_sql.LabSqlError, match="vazia"):
        db.query("   ")
    with pytest.raises(lab_sql.LabSqlError, match="grande demais"):
        db.query("SELECT '" + "x" * lab_sql.MAX_SQL_CHARS + "'")


def test_fingerprint_changes_with_the_query_and_with_the_data() -> None:
    first = lab_sql.LabDatabase({"vendas_itens": SALES}, data_version="v1")
    same = first.query("SELECT 1 AS a")["fingerprint"]
    assert first.query("SELECT 1 AS a ;\n")["fingerprint"] == same         # ; e espaços no fim não mudam a identidade
    assert first.query("SELECT 2 AS a")["fingerprint"] != same
    assert lab_sql.LabDatabase({"vendas_itens": SALES}, data_version="v2").query("SELECT 1 AS a")["fingerprint"] != same


def test_catalog_lists_every_table_with_rows_period_and_documented_columns(db: lab_sql.LabDatabase) -> None:
    catalog = db.catalog()
    names = [t["name"] for t in catalog["tables"]]
    assert names == [s.name for s in lab_tables.SPECS] and len(set(names)) == len(names)
    sales = next(t for t in catalog["tables"] if t["name"] == "vendas_itens")
    assert sales["rows"] == 4 and sales["date_from"] == "2026-12-01" and sales["date_to"] == "2026-12-09"
    columns = {c["name"]: c for c in sales["columns"]}
    assert columns["valor_linha"]["type"] == "DECIMAL(18,2)" and columns["valor_linha"]["kind"] == "number"
    assert columns["semana"]["kind"] == "date" and columns["valor_linha"]["description"]
    assert next(t for t in catalog["tables"] if t["name"] == "negocio_mes")["rows"] == 0  # sem dado: tabela existe, vazia
    assert catalog["data_as_of"] == "2026-12-09"
    assert "pedido" in columns and not {"comprador", "nome", "documento", "endereco", "rastreio"} & set(columns)


def test_every_documented_column_exists_in_the_table() -> None:
    database = lab_sql.LabDatabase({}, data_version="v")
    for table in database.catalog()["tables"]:
        selected = database.query(f"SELECT * FROM {table['name']} LIMIT 0")
        assert [c["name"] for c in selected["columns"]] == [c["name"] for c in table["columns"]]


def test_a_giant_cell_is_cut_and_reported(db: lab_sql.LabDatabase) -> None:
    result = db.query("SELECT repeat('x', 5000000) AS grande, 'ok' AS pequena, [repeat('y', 5000000)] AS lista")
    grande, pequena, lista = result["rows"][0]
    assert pequena == "ok"
    assert len(grande) == lab_sql.MAX_CELL_CHARS + 1 and grande.startswith("xxx") and grande.endswith("…")
    assert len(lista[0]) == lab_sql.MAX_CELL_CHARS + 1  # dentro de lista/estrutura também
    assert result["cells_truncated"] == 2


def test_cells_within_the_limit_are_untouched(db: lab_sql.LabDatabase) -> None:
    text = "a" * lab_sql.MAX_CELL_CHARS
    result = db.query(f"SELECT '{text}' AS texto")
    assert result["rows"] == [[text]] and result["cells_truncated"] == 0


def test_profile_and_export_paths_also_cut_giant_cells(db: lab_sql.LabDatabase) -> None:
    fetched = db.fetch_all("SELECT repeat('z', 5000000) AS grande")
    assert len(fetched["rows"][0][0]) == lab_sql.MAX_CELL_CHARS + 1 and fetched["cells_truncated"] == 1


def test_the_engine_never_writes_spill_files_to_disk(db: lab_sql.LabDatabase, tmp_path, monkeypatch) -> None:
    monkeypatch.chdir(tmp_path)
    cursor = db._connection.cursor()
    assert cursor.execute("SELECT current_setting('temp_directory')").fetchone()[0] == ""  # sem transbordo em disco
    with pytest.raises(lab_sql.LabSqlError, match="Erro no SQL"):  # estourar a memória vira erro claro, não arquivo temporário
        db.query("SELECT string_agg(repeat('y', 100000), ',') FROM range(100000)")
    assert list(tmp_path.iterdir()) == []
