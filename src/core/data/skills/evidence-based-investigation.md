---
name: evidence-based-investigation
description: Rank hypotheses, run read-only checks that distinguish competing causes, and recommend the next action from the evidence.
---

# Evidence-based investigation

## Rank hypotheses

State the observed behavior, expected behavior, affected version or environment, and strongest evidence. Rank plausible causes by what they explain. For each, name an observation that would weaken it and a check that would distinguish it from the next most plausible cause.

## Run targeted checks

Start with the authorized read-only check that best narrows the diagnosis. Record what ran, its actual result, and which hypotheses it supports or weakens. Compare against a known-good baseline when available. If a check is unavailable, record the blocker. An unavailable check supplies no evidence for or against a hypothesis.

## Pass the recommendation forward

Return the ranked hypotheses, check results, and remaining uncertainty in the reply. Recommend a fix only when the evidence supports a concrete cause. If it does not, name the next distinguishing check and its prerequisite. Close only when the evidence supports closure. Include a verification target with any proposed fix.
