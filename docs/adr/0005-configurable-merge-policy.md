# Require three checks by default and let the user configure them

**Decision accepted for the first release.**

Classification, code review and security review are initially required for every change, including documentation. Harness requests each assessment independently. The user may make any check optional for a repository in a project.

The initial policy blocks P0 and P1 findings, allows risk through Critical, sets the minimum confidence to zero and adds no tests. The orchestrator may attempt two repairs on its own local proposal. The user controls each threshold, the required tests and the repair limit. An open finding at a blocking priority still counts when its originating check is optional.

Harness records the policy and revision with the results. It reads the trusted settings from application storage outside the proposed change. Saving settings invalidates existing approvals. A stale or incomplete result cannot satisfy a required check. A new revision needs its own evidence.

**Ready** enables the user's merge decision. The host may impose stricter requirements. Posting individual check results does not establish enforcement of the whole policy. See the [review guide](../reviews.md) for configuration, delivery and verification.

## Alternative considered

Making all three checks permanently mandatory would prevent users from choosing which results should block their own repositories. Configurable requirements preserve the strict starting point and let users adapt the policy explicitly.
