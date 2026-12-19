import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { sourceFor } from './source.js'

const cases = JSON.parse(readFileSync(new URL('../../../tests/ledger-replay.json', import.meta.url), 'utf8'))
const { valueAccount, round } = vm.runInNewContext(sourceFor('model') + '\n;({valueAccount, round})')

for (const scenario of cases) {
  test(scenario.name, () => {
    const history = scenario.trades.map(([type, units, price, amount]) => {
      assert.equal(round(units * price), amount)
      return { type, units, price, amount, symbol: 'ABC', internal: true, daysAgo: 0 }
    })
    const account = { id: 1, opening: 500, stocks: {}, history }
    const result = valueAccount(account, 0, 10, (_, __, last) => last)
    assert.equal(result.rows[0]?.units ?? 0, scenario.units)
    assert.equal(result.rows[0]?.basis ?? 0, scenario.basis)
    assert.equal(result.realized, scenario.realized)
    assert.equal(result.funds, round(500 + scenario.cashChange))
  })
}
