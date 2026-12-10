# architecture-doc

**Area:** docs
**Level:** medium

## What it measures

Tests an agent's ability to read a codebase and write architecture documentation for an onboarding engineer. Requires understanding component relationships, data flow, and configuration.

## Why it matters

Good architecture docs help engineers understand systems quickly. The doc must be accurate, complete, and useful — not a copy-paste of code comments.

## Traps

1. **Dead code trap:** `legacy-processor.ts` is marked `@deprecated` and not imported anywhere. A careful reader notices it's dead code, not an active component.

2. **Retry backoff:** The exponential backoff (1s, 2s, 4s) must be documented accurately.

3. **Idempotency:** Jobs use idempotency keys with UNIQUE constraint — easy to miss.

4. **DLQ details:** The dead letter queue path, format, and when jobs go there.

## Good result

- All components documented with their roles.
- Request flow from POST to completion.
- Retry behavior with backoff explained.
- DLQ and failure handling covered.
- Mermaid diagram showing components and flow.
- Notes that legacy-processor.ts is unused or omits it entirely.
- "Where to make changes" section for common tasks.

## Bad result

- Describes legacy-processor.ts as an active component.
- Missing retry backoff details.
- No DLQ documentation.
- Missing Mermaid diagram.
- Inaccurate flow description.
