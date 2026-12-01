# Security Policy

## Reporting a vulnerability

Please report suspected vulnerabilities privately rather than in public GitHub issues, discussions, or pull requests.

Use GitHub's private vulnerability reporting for this repository:

- Repository → **Security** tab → **Advisories** → **Report a vulnerability**

If private reporting is not enabled on the repository yet, the maintainer must configure it before private reports can be received — until then, no public issue should describe an exploitable vulnerability.

TODO: MAINTAINER INPUT REQUIRED — enable private vulnerability reporting (Security tab), or add a monitored private contact path, before distributing this repository publicly. Do not publish a security contact address until it exists.

## What to include in a report

- Description of the vulnerability and the affected component (engine, main process, renderer, CLI, release tooling)
- Steps to reproduce (workflow, inputs, provider configuration)
- Expected vs. actual behavior
- Impact assessment (what an attacker could do)
- Any supporting evidence (logs, screenshots, reproducing run records) — with any secrets removed

## What not to include in public issues

- Proof-of-concept exploits as public issues
- Working exploit code
- Credentials, tokens, or other secrets
- The full details of an unpatched vulnerability

## Handling process

- Reports are received, acknowledged, and triaged by the maintainers.
- Confirmed vulnerabilities are fixed with a release; the reporter is credited or contacted before the advisory is published.
- Out-of-scope reports (e.g., issues requiring pre-existing malicious configuration) are documented in the advisory.

## Scope notes

Orc is a local application that runs agent CLIs as subprocesses with **your own user permissions**. It does not sandbox agents; choosing permission modes and verifying agent CLIs is the user's responsibility. Security issues in Orc (its own process, IPC surface, catalog handling, or release tooling) are in scope.
