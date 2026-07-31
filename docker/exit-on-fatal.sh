#!/bin/sh
# supervisord eventlistener — bring the container DOWN when a program hits FATAL.
#
# Why this exists: supervisord retries a failing program `startretries` times and
# then parks it in FATAL, never touching it again. PID 1 (supervisord) stays
# alive, so Docker still reports the container "up" and `restart: unless-stopped`
# never fires. A worker that fails every boot attempt would be permanently gone
# while the API keeps serving and BullMQ jobs pile up unconsumed — the exact
# failure the pre-single-container setup could not have (Docker restarted the
# worker container forever). Shutting supervisord down converts FATAL into a
# container exit, handing recovery — with Docker's restart backoff — back to the
# restart policy.
#
# stdout is the event-protocol channel: every diagnostic MUST go to stderr, and
# `redirect_stderr` must stay false for this program or the protocol corrupts.
set -eu

while true; do
  printf 'READY\n'

  # Header looks like:
  #   ver:3.0 server:supervisor serial:7 ... eventname:PROCESS_STATE_FATAL len:74
  IFS= read -r header || exit 0
  len=$(printf '%s' "$header" | sed -n 's/.*len:\([0-9]\{1,\}\).*/\1/p')
  # bs=1 count=N reads exactly the declared payload and no further, so the next
  # header stays intact in the pipe (head -c may over-read via buffering).
  payload=$(dd bs=1 "count=${len:-0}" 2>/dev/null)

  printf 'RESULT 2\nOK'

  echo "[exit-on-fatal] $payload" >&2
  echo "[exit-on-fatal] a program reached FATAL — shutting the container down" >&2
  supervisorctl -c /etc/supervisord.conf shutdown >/dev/null 2>&1 || kill -TERM 1
done
