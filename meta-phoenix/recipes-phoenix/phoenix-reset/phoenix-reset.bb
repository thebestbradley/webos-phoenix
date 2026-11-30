# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0

SUMMARY = "webOS Phoenix's erase at boot: Settings' Erase Apps & Data and Erase All Content and Settings"
DESCRIPTION = "phoenix-reset.service: the erase org.webosphoenix.service.reset \
scheduled (a flag in /var/lib/phoenix/reset, which is /data/phoenix/reset on \
the A/B layout), done early in the next boot, before /var, /home and /media \
are mounted, so nothing is deleted under a running service: the data \
partition's overlays emptied (Erase Apps & Data keeps /media/internal) and \
the device starts clean, into First Use. The root slots, RAUC's state and \
com.palm.update's are never touched. The service and its script \
(erase-at-boot.sh) are services/reset, which phoenix-apps installs under \
/usr/palm/services."
HOMEPAGE = "https://github.com/thebestbradley/webos-phoenix"
SECTION = "webos/base"
LICENSE = "Apache-2.0"
LIC_FILES_CHKSUM = "file://${COMMON_LICENSE_DIR}/Apache-2.0;md5=89aea4e17d99a7cacdbeed46a0096b10"

SRC_URI = "file://phoenix-reset.service"
S = "${UNPACKDIR}"

inherit allarch systemd

SYSTEMD_SERVICE:${PN} = "phoenix-reset.service"
SYSTEMD_AUTO_ENABLE = "enable"

do_configure[noexec] = "1"
do_compile[noexec] = "1"

do_install() {
    install -d ${D}${systemd_system_unitdir}
    install -m 0644 ${UNPACKDIR}/phoenix-reset.service ${D}${systemd_system_unitdir}/
}

FILES:${PN} = "${systemd_system_unitdir}/phoenix-reset.service"
# The script (phoenix-apps: /usr/palm/services/org.webosphoenix.service.reset)
# and the shell's head, tr, rm and sync (the base utilities).
RDEPENDS:${PN} = "phoenix-apps ${VIRTUAL-RUNTIME_base-utils}"
