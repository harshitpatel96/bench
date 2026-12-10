I built a small job processing service in TypeScript. It works but I never documented how it fits together.

Could you write `docs/ARCHITECTURE.md` for a new engineer joining the project? Cover:
- The main components and what each does
- How a request flows through the system (from POST /jobs to completion)
- How the retry and backoff works
- Where to make common changes (adding a new job type, adjusting concurrency, etc.)
- A Mermaid diagram showing the components and flow

Include a section on failure handling: what happens when a job fails, retry behavior, and the dead letter queue.

Read the code carefully. Only document what's actually there.
