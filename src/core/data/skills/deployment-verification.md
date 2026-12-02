---
name: deployment-verification
description: Verify a known deployed revision with read-only smoke checks and report observed outcomes or blockers.
---

# Deployment verification

## Confirm the target

Use the supplied environment and expected revision or version. Identify the deployment record or version endpoint that can establish what is running. When a rollout spans multiple instances or regions, report which ones were checked. If access or version evidence is missing, name the prerequisite and avoid checks against an unconfirmed target.

## Run the smoke checks

Select the approved read-only checks that cover the release’s expected behavior. Confirm that the check itself leaves data and configuration untouched. Record the check, target, actual response or observation, expected result, and time when available. Redact secrets and sensitive response data.

## Pass the evidence forward

Return revision evidence and one result per required check in the reply. A verified mismatch or failed check is **fail**. A check that could not run or a revision that could not be confirmed is **blocked**. Use **pass** only when the revision and all required checks are verified.
