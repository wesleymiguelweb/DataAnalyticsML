import test from 'node:test'
import assert from 'node:assert/strict'
import { compareMetricSnapshot, daysOfStock, normalCdf, proportionZTest, wilsonInterval } from './stats'

test('normalCdf matches standard normal reference values', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-6)
  assert.ok(Math.abs(normalCdf(1.96) - 0.975) < 1e-3)
  assert.ok(Math.abs(normalCdf(-1.96) - 0.025) < 1e-3)
})

test('wilsonInterval returns sensible 95% confidence bounds', () => {
  const ci = wilsonInterval(25, 1000)
  assert.ok(ci !== null)
  assert.equal(ci.rate_pct, 2.5)
  assert.ok(ci.low_pct < 2.5 && ci.high_pct > 2.5)
  assert.equal(wilsonInterval(10, 5), null)
  assert.equal(wilsonInterval(0, 0), null)
})

test('proportionZTest distinguishes improved, worsened, inconclusive, and insufficient samples', () => {
  const improved = proportionZTest(20, 1000, 45, 1000, 'higher')
  assert.equal(improved.significant, true)
  assert.equal(improved.verdict, 'improved')
  assert.ok(improved.diff_pp === 2.5)
  assert.ok(improved.p_value !== null && improved.p_value < 0.05)

  const worsened = proportionZTest(20, 1000, 45, 1000, 'lower')
  assert.equal(worsened.significant, true)
  assert.equal(worsened.verdict, 'worsened')

  const inconclusive = proportionZTest(30, 1000, 32, 1000, 'higher')
  assert.equal(inconclusive.significant, false)
  assert.equal(inconclusive.verdict, 'inconclusive')

  const small = proportionZTest(2, 15, 4, 15, 'higher')
  assert.equal(small.sample_ok, false)
  assert.equal(small.verdict, 'insufficient_sample')

  const invalid = proportionZTest(10, 5, 2, 10, 'higher')
  assert.equal(invalid.verdict, 'insufficient_sample')
  assert.equal(invalid.rate_before_pct, null)
})

test('compareMetricSnapshot handles percent z-test, currency deltas, small samples, and incomplete states', () => {
  const inc = compareMetricSnapshot({ value: 1000 }, null, 'higher', 'currency')
  assert.equal(inc.outcome, 'incomplete')

  const pct = compareMetricSnapshot(
    { value: 2.0, sample_size: 1000, conversions: 20 },
    { value: 4.5, sample_size: 1000, conversions: 45 },
    'higher',
    'percent',
  )
  assert.equal(pct.outcome, 'improved')
  assert.equal(pct.significant, true)

  const low = compareMetricSnapshot(
    { value: 500, sample_size: 5 },
    { value: 700, sample_size: 6 },
    'higher',
    'currency',
  )
  assert.equal(low.outcome, 'insufficient_sample')

  const ok = compareMetricSnapshot(
    { value: 25, sample_size: 40 },
    { value: 18, sample_size: 45 },
    'lower',
    'percent',
  )
  assert.equal(ok.outcome, 'improved')
  assert.equal(ok.delta_abs, -7)
})

test('daysOfStock avoids division by zero and missing inputs', () => {
  assert.equal(daysOfStock(30, 60, 30), 15)
  assert.equal(daysOfStock(30, 0, 30), null)
  assert.equal(daysOfStock(null, 60, 30), null)
  assert.equal(daysOfStock(30, 60, 0), null)
})
