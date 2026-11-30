# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# OSE's System Application Manager on LuneOS's layers (meta-luneos
# recipes-webos-ose/sam). SAM kills an app that stays in a transition
# (splashing, preloading, pausing) for 10 seconds (RunningApp.h
# TIMEOUT_TRANSITION). Under emulation WAM is far slower: on the 2.0 preview
# image of 25 November 2026 under QEMU's TCG (as UTM on an iPad runs it), the
# shell's preloaded com.palm.systemui (status bar services) and
# com.palm.launcher (Just Type) took 40 s to load, were killed at 10 s, and
# nothing launched them again; under HVF they load in 2 s.
#
# Patch 1 lets SAM_TRANSITION_TIMEOUT_MS (milliseconds, 10000 to 3600000)
# raise the limit. Nothing on a device sets it, so devices keep 10 s; the
# emulated VM bundles set it on the kernel command line with systemd.setenv=
# beside their longer systemd timeouts (scripts/make-utm.sh --for ipad and
# ipad-se, scripts/vm.sh --accel tcg; tools/test-make-utm.py checks their
# values are in range). The same patch as phoenix-ember-glass-ui's; it
# applies to the SAM meta-webos-ports pins (scripts/luneos-layers.txt:
# sam.bb SRCREV 06758d82).
FILESEXTRAPATHS:prepend := "${THISDIR}/files:"
SRC_URI += "file://0001-RunningApp-let-the-environment-raise-the-transition-timeout.patch"
