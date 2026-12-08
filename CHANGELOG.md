# Changelog

This project does not publish releases yet. Follow Keep a Changelog conventions as it matures.

## [Unreleased]

- Initial professional documentation set: README, CONTRIBUTING, SECURITY, CHANGELOG, GitHub templates (this is a documentation change, not an application change).
- Community plugins: the Nodes, Skills and Workflows libraries now carry a Community listing (tab/toggle) for pre-validated, public catalog entries — a separate GitHub repository kept out of the app. Entries show a provenance badge and an untrusted-content strip; adopting one (add / drag / attach / Add to project) warns once at adoption time, copies referenced skills into the store with content-equivalent reuse, re-maps `skillIds` to the resulting store ids, and refuses the add with a clear error if anything cannot be adopted. Workflow adoption embeds resolved node data for nodes drawn from community templates and never stores the community nodes themselves. Entries are in-memory only (no persistence, no schema changes), re-validated on tab open and manual refresh, and served stale (offline) from the last cached snapshot with a banner on failure. No download counts or votes; the feed is baked at `raw.githubusercontent.com/synapse/orc-community/main` (repo created Phase 0) — an unreachable feed leaves the tab empty with a clear error, or shows the cached snapshot with a stale banner.
- Behavior change (built-in templates): a node in a built-in workflow JSON that omits `skillIds` now inherits the library entry default attachments instead of being replaced by the empty list. Five built-in templates inherit entry-default attachments on newly instantiated runs (template-verify verify -> skill-devils-advocate, template-amplified amplifier -> skill-task-amplification, template-cross-repo-change matrix and template-verify-migration matrix -> skill-cross-version-compatibility, template-observability-check docs-sync -> skill-documentation-and-adrs). Nodes with explicit `skillIds` are unaffected. This is required so community workflow templates reuse the same merge semantics; it matches the documented "node references inherit editable library defaults unless overridden" rule in `src/core/projects.ts`.
- Behavior note (community adoption): opening a community node editor already adopts its referenced skills into the store before any explicit confirm — a toast carries the warning; a cancel leaves an orphaned skill (consistent with the accepted-orphan policy). Node creation itself is unchanged.

## [0.3.0]

TODO: MAINTAINER INPUT REQUIRED — no release notes exist for v0.3.0; this placeholder should be filled in from `git log` and release history when releases begin.
