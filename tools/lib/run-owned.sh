#!/bin/sh
# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# Runs a command a test starts (a server, a fake) so that it ends with the
# test, however the test ends:
#
#   sh tools/lib/run-owned.sh OWNER_PID -- COMMAND [ARGS...]
#
# - Owner gone: while the command runs, this looks every half second for
#   process OWNER_PID (the test) and, once it is gone (killed with SIGKILL, a
#   vitest worker ended before its hooks ran, a crash), ends the command and
#   everything it started. A parent-death signal (Linux's PR_SET_PDEATHSIG)
#   would do this only on Linux; the leak this stops was on a Mac, where
#   there is none, so this polls on both.
# - Group: started in a process group of its own (tools/lib/owned-processes.cjs
#   spawns it so: Node's detached), this is the group's leader, and ending
#   the command ends the whole group: PHP's built-in server forks
#   PHP_CLI_SERVER_WORKERS workers, which PHP ends with their parent only
#   where there is a parent-death signal (php-src sapi/cli/php_cli_server.c,
#   php_cli_server_worker_install_pdeathsig: Linux and FreeBSD); on a Mac a
#   SIGTERM to the server left them running, with parent 1. Not a leader
#   (run by PHP's proc_open, which cannot start a group), it ends only the
#   command: the group is its caller's.
# - SIGTERM, SIGINT or SIGHUP to this process ends the command too.
#
# Exits with the command's status (128 + the signal's number for a
# signal), or 137 when its owner went first.

owner=$1
shift
[ "${1:-}" = -- ] && shift
if [ -z "$owner" ] || [ $# = 0 ]; then
    echo "run-owned.sh OWNER_PID -- COMMAND [ARGS...]" >&2
    exit 2
fi

"$@" &
child=$!

leader=0
pgid=$(ps -o pgid= -p $$ 2>/dev/null | tr -d ' ')
[ "$pgid" = "$$" ] && leader=1

# Ends the command and what it started: the whole group when this leads one
# (this shell ignores the SIGTERM it sends itself), else the command alone.
stop() {
    if [ $leader = 1 ]; then
        trap '' TERM
        kill -TERM 0 2>/dev/null
    else
        kill -TERM "$child" 2>/dev/null
    fi
}
# Once its owner is gone, nobody else will: what a SIGTERM has not ended
# within a second (a process that ignores it) is killed.
force() {
    sleep 1
    if [ $leader = 1 ]; then
        kill -KILL 0 2>/dev/null
    fi
    kill -KILL "$child" 2>/dev/null
}
# Asked to end: the command ends, and this with its status. (One that
# ignores SIGTERM is its caller's to kill: owned-processes.cjs's stop
# kills the group after a grace.)
ended() {
    stop
    wait "$child"
    exit "$1"
}
trap 'ended 143' TERM
trap 'ended 130' INT
trap 'ended 129' HUP

# Whether the owner is still there. When it is this shell's parent (as
# owned-processes.cjs starts it), by this shell's parent now: a process
# that dies hands its children to another at once, even while it is a
# zombie that kill -0 still finds (a container whose first process reaps
# nothing keeps those). Otherwise, by kill -0.
owner_alive() {
    if [ "$owner" = "$PPID" ]; then
        now=$(ps -o ppid= -p $$ 2>/dev/null | tr -d ' ')
        [ -z "$now" ] || [ "$now" = "$owner" ]
    else
        kill -0 "$owner" 2>/dev/null
    fi
}

while kill -0 "$child" 2>/dev/null; do
    if ! owner_alive; then
        # Its stderr may have been a pipe to the owner, gone with it: a
        # write there must not end this shell (SIGPIPE) before its work.
        trap '' PIPE
        echo "run-owned.sh: process $owner, which started $1 (process $child), is gone: it is ended" >&2 2>/dev/null || true
        stop
        force
        exit 137
    fi
    # A wait, not a plain sleep: a signal's trap runs at once, and the
    # wait collects the command once it has ended (no zombie for kill -0).
    sleep 0.5 &
    wait $! 2>/dev/null
done
wait "$child"
code=$?
# Ended by itself: anything it left in the group goes too (PHP's workers
# on a Mac, when the server itself was ended alone).
if [ $leader = 1 ]; then
    trap '' TERM
    kill -TERM 0 2>/dev/null
fi
exit $code
