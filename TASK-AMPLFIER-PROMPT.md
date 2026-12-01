# Task: Build Task Amplifier Node and Companion Skill

## Objective

Create a new first-class node in the AI orchestrator called:

**Task Amplifier**

Create a companion reusable agent skill called:

**task-amplification**

The purpose is to transform short, vague, incomplete or informal user requests into detailed, structured, implementation-ready task specifications.

The node acts as an intelligent specification layer between the user and downstream execution agents.

It must improve the quality, completeness and clarity of user instructions without changing the user's original intent or inventing requirements.

This is NOT a general-purpose prompt rewriter.

It is an intelligent requirements analyst, product strategist, technical planner and task specification generator.

Its output must be directly usable by other non-interactive coding agents.

---

# 1. Inspect the Existing Architecture

Before implementation:

1. Inspect the existing node architecture.
2. Understand how nodes receive input from upstream nodes.
3. Understand how prompts and skills are loaded.
4. Understand how agents are invoked.
5. Understand how node outputs are passed downstream.
6. Inspect existing node types and workflow presets.
7. Identify existing structured output mechanisms.
8. Identify how files and artifacts are handled.
9. Understand how execution failures are represented.

Follow existing application conventions.

Do not create a separate execution framework.

---

# 2. Create the Task Amplifier Node

Node name:

`Task Amplifier`

Node description:

"Transforms informal user requests into clear, comprehensive, context-aware and executable task specifications for downstream AI agents."

Suggested icon:

`wand-sparkles` or `file-pen-line`

Category:

Planning / Intelligence.

## Primary responsibilities

The node must:

- Understand the user's actual objective.
- Identify implicit requirements.
- Identify missing information.
- Expand incomplete instructions.
- Introduce relevant professional best practices.
- Define expected outcomes.
- Establish implementation boundaries.
- Identify technical and operational considerations.
- Define measurable acceptance criteria.
- Identify edge cases.
- Produce structured, actionable instructions.
- Preserve the original user intent.

The output should be more useful than the original prompt, not simply longer.

## Input handling

The node should accept:

### Required input

`user_request`

The original, unmodified user instruction.

### Optional inputs

`project_context`

Information about the project, repository, product or existing application.

`repository_context`

Relevant files, architecture, frameworks, conventions and dependencies discovered by previous nodes or supplied by the user.

`additional_context`

Any additional instructions, constraints or information.

`available_skills`

Skills that downstream agents can use.

`target_agent`

The intended consumer of the enhanced specification, if known.

`task_type`

Optional task classification.

Possible values:

- Website / Frontend
- Backend / API
- Full-stack
- Bug Fix
- Refactoring
- Feature Development
- Architecture
- UI / UX
- Documentation
- Research
- Testing
- Automation
- DevOps
- General

Support automatic classification when task_type is not supplied.

---

# 3. Task Understanding and Classification

Before expanding the request, classify it.

Determine:

1. What is the user trying to accomplish?
2. What is the actual deliverable?
3. What type of work is involved?
4. What is the likely target audience?
5. What context is available?
6. What information is missing?
7. What constraints are explicit?
8. What constraints are reasonably implied?
9. What would constitute successful completion?

Distinguish between:

- Explicit requirements: directly requested by the user.
- Strong implications: naturally required to achieve the request.
- Recommendations: valuable improvements, but not mandatory.
- Assumptions: details inferred because information is missing.
- Open questions: information that cannot safely be inferred.

Never silently convert recommendations or assumptions into explicit user requirements.

---

# 4. Intelligent Context Discovery

If repository access and tools are available, use them when they materially improve the specification.

For software development tasks, inspect:

- Project structure.
- Existing implementation.
- Framework and language.
- Architecture.
- Existing patterns.
- Relevant components.
- Dependencies.
- Tests.
- Existing documentation.
- Related functionality.

For frontend tasks, additionally consider:

- Design system.
- Existing UI patterns.
- Responsive behaviour.
- Accessibility conventions.
- Existing component libraries.
- Available design assets.

For backend tasks, additionally consider:

- API conventions.
- Data models.
- Authentication.
- Authorization.
- Error handling.
- Existing services.
- Database constraints.
- Logging and observability.

Do not inspect the entire repository unnecessarily.

Prioritize context that materially affects the requested task.

If repository tools are unavailable, clearly distinguish known project context from assumptions.

Never invent the framework, architecture or existing implementation.

---

# 5. Intelligent Task Expansion

This is the core functionality.

Expand requests using the relevant domain knowledge.

Do not use the same generic template for every task.

Adapt the specification to the actual task type.

## Example: Website Creation

Original request:

"Build a website for a car company."

The amplifier should consider:

### Product and business understanding

- What is the company selling?
- Who is the target audience?
- What is the primary purpose of the website?
- What actions should visitors take?

When these details are missing, use clearly labelled assumptions or open questions.

### Design and experience

- Brand identity.
- Visual direction.
- Typography.
- Colour system.
- Photography and imagery.
- Page hierarchy.
- Navigation.
- Responsive behaviour.
- Animations and interactions.
- Accessibility.

### Functional requirements

Potentially relevant features:

- Homepage.
- Vehicle catalogue.
- Individual vehicle pages.
- Vehicle specifications.
- Image galleries.
- Comparison functionality.
- Contact and enquiry forms.
- Dealer information.
- Brand story.

Only include functionality appropriate to the request.

### Technical requirements

- Inspect the existing framework.
- Follow project conventions.
- Use reusable components.
- Optimize images.
- Implement responsive layouts.
- Ensure accessibility.
- Validate routes and interactions.

### Acceptance criteria

Define specific, verifiable conditions for completion.

Do not automatically add ecommerce, payments, customer accounts or backend infrastructure unless justified.

## Example: Bug Fix

Original request:

"The live output tab isn't updating correctly."

The amplifier should identify:

- Expected behaviour.
- Actual behaviour.
- Reproduction steps.
- Relevant components.
- Possible causes to investigate.
- Existing behaviour that must be preserved.
- Regression risks.
- Tests required.
- Acceptance criteria.

It must not assume a particular root cause without evidence.

## Example: New Feature

Original request:

"Add multiple agents running at the same time."

The amplifier should expand this into considerations such as:

- Concurrent execution.
- Resource management.
- Agent isolation.
- Execution status.
- Cancellation.
- Error handling.
- Result aggregation.
- UI feedback.
- Configuration.
- Backward compatibility.
- Testing.

These are areas to investigate and specify, not automatic permission to introduce unnecessary complexity.

---

# 6. Professional Specification Structure

Every enhanced task should use a structured format appropriate to its complexity.

Use the following sections where relevant.

## A. Task Overview

- Clear task title.
- Short description.
- Primary objective.
- Desired outcome.

## B. Context

- Original user request.
- Project context.
- Existing implementation.
- Relevant constraints.

## C. Requirements

Separate into:

- Functional requirements.
- Non-functional requirements.
- UX/UI requirements where applicable.
- Technical requirements.
- Integration requirements.

## D. Scope

Clearly define:

- What must be implemented.
- What is optional.
- What is explicitly out of scope.
- What existing behaviour must be preserved.

## E. Implementation Guidance

Provide actionable implementation steps.

Order them logically.

Avoid prescribing unnecessary implementation details when the agent should inspect and decide based on the actual project.

## F. Edge Cases

Identify relevant failure scenarios and unusual conditions.

## G. Acceptance Criteria

Define objectively verifiable completion conditions.

Prefer checkable statements over subjective descriptions.

## H. Validation

Specify:

- Tests.
- Build checks.
- Runtime checks.
- Browser checks where relevant.
- Regression checks.

## I. Assumptions

List every inferred detail.

Mark each with `[ASSUMPTION]`.

## J. Recommendations

List useful suggestions that are not mandatory.

Mark each with `[OPTIONAL]`.

## K. Open Questions

List only genuinely important unanswered questions.

Do not create questions simply to make the specification look comprehensive.

---

# 7. Preserve User Intent

This is a critical requirement.

The amplifier must never turn a simple task into an unnecessarily large project.

Follow these rules:

1. Preserve the user's original objective.
2. Do not introduce unrelated features.
3. Do not expand scope without justification.
4. Do not invent business requirements.
5. Do not invent design preferences.
6. Do not assume technologies without evidence.
7. Do not turn optional recommendations into mandatory requirements.
8. Do not over-engineer straightforward tasks.
9. Prefer the simplest implementation that satisfies the objective.
10. Keep the final specification proportional to the complexity of the request.

A short task may only need a short enhancement.

A complex task may need a comprehensive specification.

**The goal is maximum clarity, not maximum prompt length.**

---

# 8. Clarification Strategy

The node must support two execution modes.

## Mode A: Autonomous (Default)

This is the default mode for orchestrated workflows.

The agent must not wait for user input.

It should:

- Infer reasonable details where safe.
- Label inferred details as assumptions.
- Identify important unanswered questions.
- Avoid blocking execution unnecessarily.
- Produce a usable specification.

If an essential detail cannot be inferred safely, explicitly flag it as a blocker.

Do not pretend that the missing information has been resolved.

## Mode B: Interactive

If the orchestrator supports user-facing interactive nodes, allow the agent to ask up to three focused clarification questions.

Ask questions only when their answers would materially change the implementation.

Prioritize:

1. Questions affecting the core objective.
2. Questions affecting major architecture or functionality.
3. Questions affecting significant design or business decisions.

Avoid asking about minor implementation details that the coding agent can decide independently.

---

# 9. Specification Quality Review

Before producing the final output, the amplifier must perform an internal quality review.

Check:

- Is the original objective preserved?
- Is the task unambiguous?
- Are requirements actionable?
- Are assumptions clearly labelled?
- Are optional recommendations separated?
- Are acceptance criteria verifiable?
- Are there contradictory instructions?
- Is the scope appropriate?
- Are there unnecessary requirements?
- Can a non-interactive agent execute this specification without needing the original conversation?

If problems are found, improve the specification before returning it.

Do not expose private chain-of-thought or internal reasoning.

Return decisions, assumptions and concise explanations instead.

---

# 10. Companion Skill: task-amplification

Create a reusable skill named:

`task-amplification`

Suggested structure:

```text
skills/
  task-amplification/
    SKILL.md
    references/
      task-classification.md
      specification-templates.md
      domain-checklists.md
      quality-criteria.md
    evals/
      evals.json
```

Adapt this structure to the orchestrator's existing skill conventions.

## SKILL.md

The skill must define:

- Purpose.
- When to activate.
- When not to activate.
- Core principles.
- Task classification.
- Context discovery.
- Requirements extraction.
- Domain-specific expansion.
- Assumption handling.
- Scope control.
- Acceptance criteria generation.
- Output structure.
- Quality review.

The skill should be reusable independently of the Task Amplifier node.

Other agents should be able to load it when they need to transform informal requests into professional task specifications.

## Reference files

### task-classification.md

Explain how to identify task categories and select relevant expansion strategies.

### specification-templates.md

Provide adaptable specification structures for:

- Website creation.
- Frontend development.
- Backend development.
- Bug fixes.
- Feature implementation.
- Refactoring.
- Architecture.
- Documentation.
- Testing.
- Research.

### domain-checklists.md

Provide domain-specific considerations.

Avoid forcing irrelevant checklists into unrelated tasks.

### quality-criteria.md

Define how to evaluate the quality, completeness, accuracy and proportionality of an enhanced task.

## Skill efficiency

Do not load all reference files into every invocation.

The skill should instruct the agent to load only the references relevant to the current task.

---

# 11. Output Contract

The node must produce two outputs:

### Output 1: Enhanced Task Specification

A clean, standalone Markdown document.

Suggested artifact:

`artifacts/task-amplification/enhanced-task.md`

It must be directly usable as the main instruction for downstream coding agents.

It must contain enough context to stand alone without requiring the downstream agent to read the original conversation.

### Output 2: Amplification Metadata

A concise machine-readable summary.

Suggested structure:

```json
{
  "status": "success",
  "task_type": "frontend",
  "complexity": "high",
  "original_intent": "Build a website for a car company",
  "enhanced_title": "Create a premium automotive brand website",
  "assumptions": [],
  "open_questions": [],
  "blockers": [],
  "optional_recommendations": [],
  "required_skills": [
    "frontend-design-master"
  ],
  "ready_for_execution": true,
  "artifact": "artifacts/task-amplification/enhanced-task.md"
}
```

Adapt the schema to existing orchestrator conventions.

Use deterministic validation where possible.

If the artifact is missing or invalid, do not report success.

---

# 12. Skill Discovery and Integration

Allow the amplifier to identify relevant skills available in the orchestrator.

For example, when a user requests website creation:

- frontend-design-master
- task-amplification

For backend development:

- Relevant backend architecture or development skills, if available.

For testing:

- Relevant testing skills, if available.

The amplifier should recommend skills to downstream nodes without automatically loading every available skill.

Never invent skill names.

Use the actual available skill registry.

Do not assume a skill exists just because its name appears in an example.

---

# 13. Node UX

Create a clean, understandable node configuration interface.

Suggested settings:

- Amplification mode: Autonomous / Interactive.
- Task classification: Automatic / Manual.
- Context discovery: Enabled / Disabled.
- Include implementation guidance: Enabled / Disabled.
- Include optional recommendations: Enabled / Disabled.
- Maximum clarification questions: 3.
- Output verbosity: Concise / Detailed / Comprehensive.
- Target agent: Optional.

Defaults:

- Autonomous.
- Automatic classification.
- Context discovery enabled when available.
- Implementation guidance enabled.
- Optional recommendations enabled.
- Detailed output.
- Target agent inferred when possible.

Do not overload the node with unnecessary settings.

---

# 14. Workflow Integration

Make the node available independently and as part of workflow presets.

Suggested workflow:

User Input
    ↓
Task Amplifier
    ↓
Execution Planner
    ↓
Specialized Coding Agent
    ↓
Reviewer
    ↓
Final QA

If an existing workflow already contains a planning or task analysis node, inspect whether the Task Amplifier complements it or overlaps with it.

Do not duplicate responsibilities unnecessarily.

The enhanced task specification should become the authoritative task input for downstream nodes.

Downstream nodes should receive:

- The enhanced specification.
- Relevant repository context.
- Required skills.
- Relevant upstream artifacts.

Do not force them to reconstruct the requirements from raw stdout.

---

# 15. Testing and Evaluation

Create an evaluation dataset containing at least eight realistic input prompts.

Include:

1. Very vague website creation request.
2. Detailed website request.
3. Simple bug fix.
4. Complex feature request.
5. Refactoring request.
6. Documentation request.
7. Request with contradictory requirements.
8. Request with insufficient critical information.

For each evaluation, define:

- Original input.
- Expected classification.
- Expected requirements.
- Expected assumptions.
- Expected open questions.
- Expected acceptance criteria.
- Failure conditions.

Evaluate the amplifier for:

- Intent preservation.
- Completeness.
- Accuracy.
- Actionability.
- Scope control.
- Assumption transparency.
- Proportionality.
- Downstream executability.

The system must not score higher merely because it generates longer specifications.

Include at least one test where the correct response is to make only a small improvement to an already detailed prompt.

---

# 16. Final Deliverables

Implement the feature in the actual orchestrator.

Deliver:

1. New Task Amplifier node.
2. Complete task-amplification companion skill.
3. Supporting skill reference files.
4. Evaluation dataset.
5. Node input/output definitions.
6. Structured output validation.
7. Workflow integration.
8. Example enhanced task specification.
9. Tests and validation results.

Do not stop after creating the skill or writing a proposed implementation plan.

Implement and test the actual functionality.

Do not modify unrelated application features.

---

# Final Design Principle

The Task Amplifier should behave like an experienced technical product manager who receives an informal idea and turns it into a professional task brief that a team of engineers can execute.

It should know what questions to consider, what details matter, what requirements are missing, what assumptions are safe, and what success looks like.

It must improve the instruction without hijacking the user's intent.

**Make vague requests actionable. Make complex requests understandable. Make execution predictable.**
