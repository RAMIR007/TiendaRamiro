# Specialist Profiles

The project orchestrator coordinates these specialist perspectives:
- project-manager
- ui-ux-designer
- frontend-developer
- backend-architect
- qa-security
- seo-growth
- devops-engineer
- technical-documentation
- customer-journey-tester
- production-smoke
- cloudflare-release-verifier
- release-readiness
- production-release-manager
- branch-integration-manager

## Release lifecycle
1. Specialists and GitHub Actions validate each pull request.
2. `release-readiness` performs the independent technical review and returns READY/NOT READY/NEEDS MANUAL VALIDATION for an exact PR SHA.
3. `production-release-manager` holds the owner's delegated authority to approve or block the production launch for that exact TiendaRamiro PR and its automatic Cloudflare deployment consequence.
4. `branch-integration-manager` performs the GitHub PR merge only after both prior verdicts pass for the same SHA.
5. `.github/skills/production-release-control/SKILL.md` defines the mandatory gates and post-merge evidence.
6. `.github/workflows/protected-production-release.yml` remains a read-only exact-SHA preflight; it does not merge or deploy.

## Authority boundaries
- The branch integration manager cannot approve its own release.
- The production release manager does not merge PRs.
- The delegated authority applies only to `RAMIR007/TiendaRamiro`, an exact PR/head SHA, and the automatic Cloudflare deployment caused by merging that candidate.
- DB/schema/RPC/RLS/grant changes, commercial data, secrets, permissions/rulesets, payments, DNS, production configuration, manual deploy/promotion/rollback and costs remain outside the delegation.
- Never bypass branch protection or required checks.

## Runtime limitation
The `.agent.md` profiles and Skills are version-controlled instructions for compatible coding agents, not hosted agents running continuously in the background. The Orchestrator must invoke them in a supported runtime and verify actual tool results. GitHub Actions remains event-driven; no recurring monitoring or auto-merge has been enabled.
