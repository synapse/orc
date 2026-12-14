---
name: characterization-testing
description: Pin down what legacy code actually does before changing it: write tests that record current behaviour, prove they can fail, and leave production code untouched. Use when code has no tests and must be modified or refactored.
---

# Characterization testing

A characterization test records what the code does **today**, right or wrong. Its job is to make later changes safe, not to prove correctness.

## Process
1. **Find the seams.** Read the code and list its observable behaviours: return values, side effects, errors, edge inputs. Pick the entry points you can call from a test.
2. **Write the test, assert what happens.** Call the code with real inputs, observe the result, and assert exactly that. Do not assert what you think it should do. If you find a bug, record the current behaviour, name the test so the bug is obvious, and note the bug separately.
3. **Cover the risky paths first**: branches, error handling, boundaries, anything the planned change will touch. Breadth over depth.
4. **Make tests deterministic.** Fix clocks, random seeds, ordering and external calls (stub or fake them). Do not drop an assertion just because it is flaky; isolate the cause. Only if that is impossible, drop that single assertion and say so.
5. **Prove each test can fail.** A test that cannot fail protects nothing. Check that it asserts specific values, not just that nothing threw. When you can do so safely, confirm a deliberate change in a scratch copy makes it fail; otherwise reason from the assertion and say that you did not run it.
6. **Leave production code alone.** If it is untestable as written, report the minimal seam needed instead of editing it in this step.

## Do not
- Rewrite or "improve" the code under test.
- Assert on implementation details such as private calls or call counts, unless that is the behaviour.
- Skip, xfail or delete a failing test to make the run green.

## Done when
Every planned behaviour has a passing test that would fail if the behaviour changed, and the only changed files are tests and their fixtures.
