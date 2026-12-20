import test from 'node:test'
import assert from 'node:assert/strict'
import { labSqlEngine } from './labSql.js'

test('labSqlEngine: getCatalog returns all fact tables, dimensions and templates', () => {
  const cat = labSqlEngine.getCatalog()
  assert.ok(Array.isArray(cat.tables))
  assert.ok(cat.tables.length >= 7)
  const names = cat.tables.map((t: { name: string }) => t.name)
  assert.ok(names.includes('vendas_itens'))
  assert.ok(names.includes('ads_campanha_semana'))
  assert.ok(names.includes('ads_anuncio_periodo'))
  assert.ok(names.includes('anuncios_desempenho'))
  assert.ok(names.includes('dim_anuncio'))
  assert.ok(names.includes('dim_campanha'))
  assert.ok(names.includes('dim_data'))
  assert.ok(Array.isArray(cat.templates))
  assert.ok(cat.templates.length >= 8)
})

test('Operação 1: Joins & Self Joins - executa com sucesso', () => {
  const sql = `
    SELECT 
      v.semana AS semana_atual,
      count(*) AS total_linhas
    FROM vendas_itens v
    LEFT JOIN vendas_itens ant ON ant.semana = date(v.semana, '-7 days')
    GROUP BY v.semana
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.equal(res.truncated, false)
  assert.ok(Array.isArray(res.rows))
})

test('Operação 2: CTEs e Subconsultas - executa com sucesso', () => {
  const sql = `
    WITH resumo_ads AS (
      SELECT anuncio_num, sum(gasto) AS gasto
      FROM ads_anuncio_periodo
      WHERE anuncio_num IS NOT NULL
      GROUP BY anuncio_num
    ),
    resumo_vendas AS (
      SELECT anuncio_num, sum(valor_linha) AS faturamento
      FROM vendas_itens
      WHERE anuncio_num IS NOT NULL
      GROUP BY anuncio_num
    )
    SELECT a.anuncio_num, a.gasto, v.faturamento
    FROM resumo_ads a
    LEFT JOIN resumo_vendas v USING (anuncio_num)
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'anuncio_num'))
  assert.ok(res.columns.some((c) => c.name === 'gasto'))
  assert.ok(res.columns.some((c) => c.name === 'faturamento'))
})

test('Operação 3: Funções de Janela (Window Functions) - executa com sucesso', () => {
  const sql = `
    SELECT 
      semana,
      sum(valor_linha) AS faturamento,
      sum(sum(valor_linha)) OVER () AS faturamento_global,
      round(100.0 * sum(valor_linha) / nullif(sum(sum(valor_linha)) OVER (), 0), 2) AS pct_global
    FROM vendas_itens
    GROUP BY semana
    ORDER BY semana
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'pct_global'))
})

test('Operação 4: AGRUPAR POR & TER (GROUP BY & HAVING) - executa com sucesso', () => {
  const sql = `
    SELECT 
      campanha,
      sum(gasto) AS gasto_total,
      sum(receita) AS receita_total
    FROM ads_campanha_semana
    GROUP BY campanha
    HAVING sum(gasto) >= 0
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'campanha'))
  assert.ok(res.columns.some((c) => c.name === 'gasto_total'))
})

test('Operação 5: Funções de Classificação (Ranking) - executa com sucesso', () => {
  const sql = `
    SELECT 
      anuncio_num,
      sum(valor_linha) AS total,
      ROW_NUMBER() OVER (ORDER BY sum(valor_linha) DESC) AS linha_num,
      RANK() OVER (ORDER BY sum(valor_linha) DESC) AS posicao_ranking,
      DENSE_RANK() OVER (ORDER BY sum(valor_linha) DESC) AS rank_denso
    FROM vendas_itens
    WHERE anuncio_num IS NOT NULL
    GROUP BY anuncio_num
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'posicao_ranking'))
  assert.ok(res.columns.some((c) => c.name === 'linha_num'))
})

test('Operação 6: Funções de Períodos (mês, semana, dia) - executa com sucesso', () => {
  const sql = `
    SELECT 
      strftime('%Y-%m', data) AS mes_formatado,
      strftime('%W', data) AS semana_ano,
      strftime('%w', data) AS dia_semana,
      date(data, '+7 days') AS data_mais_7_dias,
      count(*) AS total_itens
    FROM vendas_itens
    GROUP BY 1, 2, 3, 4
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'mes_formatado'))
  assert.ok(res.columns.some((c) => c.name === 'semana_ano'))
})

test('Operação 7: Funções de String - executa com sucesso', () => {
  const sql = `
    SELECT 
      UPPER(TRIM(coalesce(status, ''))) AS status_maiusculo,
      LOWER(coalesce(produto, '')) AS produto_minusculo,
      SUBSTR(coalesce(anuncio, ''), 1, 3) AS prefixo_anuncio,
      REPLACE(coalesce(anuncio, ''), 'MLB', '') AS anuncio_sem_mlb,
      (coalesce(sku, 'S/SKU') || ' - ' || coalesce(produto, 'S/PROD')) AS rotulo_composto
    FROM vendas_itens
    LIMIT 10
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'status_maiusculo'))
  assert.ok(res.columns.some((c) => c.name === 'rotulo_composto'))
})

test('Operação 8: Registros Duplicados e Higienização - executa com sucesso', () => {
  const sql = `
    WITH itens_numerados AS (
      SELECT 
        pedido,
        sku,
        valor_linha,
        ROW_NUMBER() OVER (PARTITION BY pedido, sku ORDER BY valor_linha DESC) AS rn
      FROM vendas_itens
    )
    SELECT pedido, sku, valor_linha
    FROM itens_numerados
    WHERE rn = 1
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'pedido'))
})

test('Operação 9: Agregações e Razão de Somas - executa com sucesso', () => {
  const sql = `
    SELECT 
      semana_inicio,
      sum(gasto) AS gasto,
      sum(receita) AS receita,
      round(sum(receita) / nullif(sum(gasto), 0), 2) AS roas,
      round(100.0 * sum(gasto) / nullif(sum(receita), 0), 2) AS acos_pct
    FROM ads_campanha_semana
    GROUP BY semana_inicio
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.ok(res.columns.some((c) => c.name === 'roas'))
  assert.ok(res.columns.some((c) => c.name === 'acos_pct'))
})

test('labSqlEngine: profileQuery and exportCsv work properly', () => {
  const sql = 'SELECT 1 as num, \'2026-03-01\' as dt, \'item A\' as nome'
  const prof = labSqlEngine.profileQuery(sql)
  assert.equal(prof.status, 'ok')
  assert.equal(prof.rows, 1)

  const csv = labSqlEngine.exportCsv(sql)
  assert.ok(csv.startsWith('\uFEFF# Consulta:'))
  assert.ok(csv.includes('"num";"dt";"nome"'))
})

test('TACOS e Atribuicao Avancada: executa com sucesso', () => {
  const sql = `
    SELECT 
      100.0 AS gasto_ads,
      1000.0 AS faturamento_total,
      round(100.0 * 100.0 / nullif(1000.0, 0), 2) AS tacos_calculado
  `
  const res = labSqlEngine.executeQuery(sql)
  assert.equal(res.rows[0][2], 10.0)
})

test('labSqlEngine: rejects non-SELECT or write operations', () => {
  assert.throws(() => {
    labSqlEngine.executeQuery('DROP TABLE vendas_itens')
  }, /Apenas instruções de leitura/)

  assert.throws(() => {
    labSqlEngine.executeQuery('DELETE FROM vendas_itens')
  }, /Apenas instruções de leitura/)
})

