#!/bin/sh
# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# The erase that org.webosphoenix.service.reset scheduled (reset.js), done
# early in the next boot by phoenix-reset.service (meta-phoenix
# recipes-phoenix/phoenix-reset): before /var, /home and /media are mounted
# on the A/B layout, before any service on a plain root, so nothing is
# deleted from under a running service.
#
# The flag holds the level, one word:
#   erase   Erase Apps & Data: apps, their data, accounts, settings; the
#           files on the USB drive (/media/internal) kept
#   full    Erase All Content and Settings (Full Erase): those files too
#
# On the A/B layout (docs/HARDWARE.md, phoenix-slots-generator) what the
# user changed is the upper layer of the /var, /home and /media overlays on
# the data partition, and /var/lib/phoenix is /data/phoenix: emptying them
# puts the device back to the running slot's image. Never touched: the
# root slots, RAUC's state (/data/rauc), com.palm.update's downloads and
# state (/data/phoenix/updates).
#
# On a plain root (an image started on its own, without the data
# partition) the user's data is in place under /var, /home and /media: the
# directories below go, and nothing else of /var (the package database, the
# logs) is touched.
#
# PHOENIX_RESET_ROOT is for the tests (reset.test.ts): the device's root.
#
# STATUS: written against the tests; not yet run on a device.

set -u

ROOT=${PHOENIX_RESET_ROOT:-}
say() { echo "phoenix-reset: $*"; }

# Empties a directory (its hidden entries too), keeping the directory and
# the names given after it.
empty() {
    dir=$1
    shift
    [ -d "$dir" ] || return 0
    for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do
        [ -e "$entry" ] || [ -L "$entry" ] || continue
        name=${entry##*/}
        keep=
        for k in "$@"; do
            [ "$name" = "$k" ] && keep=1
        done
        [ -n "$keep" ] || rm -rf -- "$entry"
    done
}

flag=
for f in "$ROOT/data/phoenix/reset/pending" "$ROOT/var/lib/phoenix/reset/pending"; do
    if [ -f "$f" ]; then
        flag=$f
        break
    fi
done
[ -n "$flag" ] || exit 0

level=$(head -n 1 "$flag" | tr -d ' \r\n')
case $level in
    erase|full) ;;
    *)
        say "unknown level '$level' in $flag: nothing erased"
        rm -f -- "$flag"
        exit 0
        ;;
esac
say "erasing ($level)"

if [ -d "$ROOT/data/overlay" ]; then
    # The A/B layout: the overlays' upper layers (their work directories
    # with them) and /var/lib/phoenix. fprintd's prints (/var/lib/fprint,
    # below) are in /var's upper layer: they go with it.
    for d in var home; do
        empty "$ROOT/data/overlay/$d/upper"
        empty "$ROOT/data/overlay/$d/work"
    done
    if [ "$level" = full ]; then
        empty "$ROOT/data/overlay/media/upper"
    else
        # The USB drive's files are kept; the apps installed under /media
        # (/media/cryptofs) and the rest go.
        empty "$ROOT/data/overlay/media/upper" internal
    fi
    empty "$ROOT/data/overlay/media/work"
    empty "$ROOT/data/phoenix" updates
else
    # A plain root: the user's data where OSE and Phoenix keep it. db8
    # (/var/db), the preferences and the Luna services' data (/var/luna,
    # /var/palm), WebAppMgr's web storage and cookies (/var/lib/wam),
    # connman's networks, BlueZ's pairings, the enrolled fingerprints
    # (below), Phoenix's services' state (/var/lib/phoenix but its updates),
    # the user's home, the installed apps.
    #
    # The fingerprints: com.webosphoenix.biometric keeps only names and ids
    # (/var/lib/phoenix/biometric); the prints are fprintd's, in its state
    # directory, /var/lib/fprint/<user>/<driver>/<device id>/<finger>
    # (fprintd's src/file_storage.c: FILE_STORAGE_PATH "/var/lib/fprint",
    # or $STATE_DIRECTORY; data/fprintd.service.in: StateDirectory=fprint,
    # "This always corresponds to /var/lib/fprint"; meson.build:
    # storage_path, localstatedir/lib/fprint). An erase takes them, as an
    # iPhone's takes Touch ID's; Reset All Settings never comes here, so it
    # keeps them. The directory stays, empty (fprintd's own, 0700). On a
    # Halium device the prints are the HAL's, in Android's storage or its
    # TEE: the bridge (docs/CLICKS-COMMUNICATOR.md, 3) must remove them.
    for d in var/db var/luna var/palm var/lib/wam var/lib/connman var/lib/bluetooth var/lib/fprint media/cryptofs; do
        empty "$ROOT/$d"
    done
    empty "$ROOT/var/lib/phoenix" updates
    empty "$ROOT/home"
    [ "$level" = full ] && empty "$ROOT/media/internal"
fi

rm -f -- "$flag"
sync
say "erased ($level)"
exit 0
