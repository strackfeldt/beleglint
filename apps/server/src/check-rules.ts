// A thread that compiles rule sets and ends, with an error if one cannot be used. See peppol.ts.
import { workerData } from "node:worker_threads"
import { createValidator, type CustomRuleSet } from "beleglint"

const customRuleSets = workerData as CustomRuleSet[]
const validator = createValidator({ customRuleSets })
for (const { ruleSet } of customRuleSets) {
  const name = `${ruleSet.id}@${ruleSet.version}`
  await validator.warmUp(name).catch((e: Error) => {
    throw new Error(`${name}: ${e.message}`)
  })
}
