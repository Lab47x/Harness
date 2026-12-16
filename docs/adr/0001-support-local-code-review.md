# Review local Git changes and hosted requests

**Decision accepted for the first release.**

A coding project can review local Git changes without a remote. Supported hosted requests are GitHub.com pull requests and GitLab.com or HTTPS self-managed GitLab merge requests. Each connection belongs to a project checkout.

The [review inbox](../reviews.md) uses one set of checks for these paths. A local review compares a base with a commit, branch or working-tree snapshot. Local blockers go to the project orchestrator. It can attempt bounded repairs on its own local proposal branches. A working-tree snapshot must be committed and reviewed again before merging.

Hosted requests retain their host, repository, request number and revision identifiers. Monitoring other contributors, publishing feedback, reporting results and merging each require a separate choice. Hosted reviews read the proposed change without checking it out. Contributors receive feedback through the host when posting is enabled.

The user decides whether to merge under the [merge policy](0005-configurable-merge-policy.md). Local enforcement applies inside Harness. Hosted repositories can impose additional rules.
