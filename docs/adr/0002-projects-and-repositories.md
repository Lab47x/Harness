# Keep project identity independent of repository identity

A project can span several repositories, and two projects can use the same repository. The project owns its conversation, memory, schedules and browser sessions. A repository path alone cannot identify that state because opening the same library for another project would expose decisions and sessions from the first one. [Saved login permissions](0003-saved-logins-and-browser-sessions.md) can span projects with the user's consent.
