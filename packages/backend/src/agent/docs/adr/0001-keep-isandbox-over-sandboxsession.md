# Keep the in-house `ISandbox` abstraction; do not adopt AI SDK's `SandboxSession`

We evaluated replacing our `ISandbox` interface with the AI SDK's `SandboxSession` (staged P0–P4) to ride the official
abstraction, and reverted the whole attempt. `SandboxSession` has no `readdir`, and routing `grep`/`ls`/`glob` through
its `run` breaks on the Windows desktop build, which has no git-bash. We keep `ISandbox`; the reference pattern to
follow instead is Claude Code's — vendor an `rg` binary + native `fs`, and expose the shell only through a Bash tool.

## Consequences

Two side wins from the aborted work were kept, so the attempt was not wasted: subagents now share a flat sandbox (the
scoped-sandbox layer was dropped) and `runCode` was removed.
