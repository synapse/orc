---
name: cross-version-compatibility
description: Identify producer and consumer version pairs that can coexist during rollout and verify each required combination.
---

# Cross-version compatibility

## Build the matrix

Identify the contract being changed and pin the versions on both sides. Consider old–old, old–new, new–old, and new–new as applicable. Include old readers and new writers, or new readers and old writers, when persisted data can outlive a deploy. Mark a combination out of scope only when the rollout or recovery order prevents it, and explain why.

## Check each required pair

Use an existing authorized check or inspect supplied test evidence. Look at the changed contract, including defaults, optional fields, unknown values, and behavior with previously written data where relevant. Record exact versions, command or evidence source, and observed outcome per pair. Keep project and deployment state read-only.

## Pass the results forward

Return a table with versions, expected behavior, observed evidence, and **pass**, **fail**, or **blocked** for each required pair. Name the missing prerequisite for blocked pairs. List the rollout and recovery order constraints that follow from the evidence, and identify any assumptions that still need confirmation.
