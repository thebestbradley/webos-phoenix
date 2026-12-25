# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0

# The base image of the stack this build is on (conf/layer.conf): webOS
# OSE's webos-image (build-webos), or LuneOS's image (meta-webos-ports;
# docs/DECISIONS.md, 15 October 2026) without LuneOS's shell and apps: its
# luneos-extended feature is packagegroup-luneos-extended, which brings
# luna-next-cardshell, the LuneOS apps and Preware
# (meta-luneos/classes/luneos_image.bbclass:1, recipes-core/images/luneos-image.inc:6).
# Both inherit webos_image, whose packagegroup-webos-extended is the webOS
# platform (WebAppMgr, SAM, luna-surfacemanager, db8 and the services).
PHOENIX_BASE_IMAGE ?= "recipes-core/images/webos-image.bb"
PHOENIX_BASE_IMAGE:luneos = "recipes-core/images/luneos-image.inc"
require ${PHOENIX_BASE_IMAGE}
IMAGE_FEATURES:remove:luneos = "luneos-extended"

DESCRIPTION = "webOS image with the Phoenix mobile shell"

# A production image (docs/PRE-IMAGE-CHECKLIST.md X1, OPEN-QUESTIONS Q66):
# OSE builds every image as a pre-release unless WEBOS_DISTRO_PRERELEASE is
# empty ("devel" by default, webos_prerelease_dep.bbclass), which brings
# debug-tweaks (root without a password) and a Dropbear SSH server that
# starts at boot (webos_image.bbclass). PHOENIX_PRODUCTION = "1" in
# local.conf takes both out of this image whatever the distro says;
# Developer Mode is then the way in.
PHOENIX_PRODUCTION ?= "0"
IMAGE_FEATURES:remove = "${@'debug-tweaks ssh-server-dropbear ssh-server-openssh' if d.getVar('PHOENIX_PRODUCTION') == '1' else ''}"
# LuneOS's image has root without a password through debug-tweaks' newer
# names (LUNEOS_IMAGE_DEFAULT_FEATURES, meta-luneos/classes/luneos_image.bbclass:4).
IMAGE_FEATURES:remove:luneos = "${@'allow-empty-password empty-root-password allow-root-login' if d.getVar('PHOENIX_PRODUCTION') == '1' else ''}"

IMAGE_INSTALL:append = " phoenix-shell phoenix-keyboard phoenix-apps phoenix-pty phoenix-devices phoenix-diag packagegroup-phoenix-terminal \
    packagegroup-phoenix-assistant packagegroup-phoenix-connectors packagegroup-phoenix-accessories"

# The machine's device configuration: /etc/phoenix/device.json (form
# factor, density, buttons, the ringer switch) and the compositor's
# geometry (docs/HARDWARE.md, "Device configuration").
IMAGE_INSTALL:append = " phoenix-device-config"

# Settings > Device Info > Reset's erases, done at the next boot
# (org.webosphoenix.service.reset, phoenix-reset.service).
IMAGE_INSTALL:append = " phoenix-reset"

# Dev push (docs/DEV-PUSH.md): novad, the developer overlay at boot and
# their configuration; at image time the build id, Developer Mode off as
# built and the image's manifest stamped (phoenix-devpush.bbclass).
IMAGE_INSTALL:append = " phoenix-devmode"
# A production image has no SSH server at boot (above); Developer Mode is
# the way in: OpenSSH's, for `user` by key alone, only while it is on.
IMAGE_INSTALL:append = "${@' phoenix-devmode-ssh' if d.getVar('PHOENIX_PRODUCTION') == '1' else ''}"
inherit phoenix-devpush

# No macOS Finder files (.DS_Store, ._*, .localized) in the root file
# system, from a package of any layer: Phoenix's own recipes already leave
# them out of their packages (phoenix-no-macos-files.bbclass).
inherit phoenix-no-macos-files

# The platform's test, demo and example apps (OSE's YouTube test page, its QML
# examples) are developer apps, as Phoenix's own Notification Lab, framework
# demos and Terminal: in the launcher, the dock, Just Type and the app
# pickers only while Developer Mode is on (docs/APP-RUNTIME.md, "Developer
# apps"): conf/developer-apps.json, phoenix-developer-apps.bbclass.
inherit phoenix-developer-apps

# System updates (docs/PLATFORM-CLIENT.md, "System updates"): on a machine
# with A/B slots (PHOENIX_RAUC = "1", from its .conf, where meta-rauc is in
# the build), RAUC (its D-Bus service, which com.palm.update's `rauc`
# commands talk to), the slots and keyring (rauc-conf, the machine's), the
# data partition's mounts (phoenix-slots) and resize2fs (a slot grows to
# its partition after an install). Not meta-rauc's rauc-mark-good: it marks
# the slot good as soon as the system starts, while com.palm.update does
# when the System UI is up, so a new system that never gets there goes back
# (the boot counter, phoenix-ab-grub.cfg).
PHOENIX_RAUC ??= "0"
IMAGE_INSTALL:append = "${@' rauc rauc-service rauc-conf phoenix-slots e2fsprogs-resize2fs' if d.getVar('PHOENIX_RAUC') == '1' else ''}"
BAD_RECOMMENDATIONS:append = "${@' rauc-mark-good' if d.getVar('PHOENIX_RAUC') == '1' else ''}"
# wic leaves each partition's file system in tmp-wic until the next image
# (image_types_wic.bbclass removes it only then): the A/B disk's root slot is
# another 4 GiB or more there. The disk itself is in DEPLOY_DIR_IMAGE.
phoenix_wic_tidy() {
    rm -rf ${WORKDIR}/tmp-wic
}
do_image_wic[postfuncs] += "${@'phoenix_wic_tidy' if d.getVar('PHOENIX_RAUC') == '1' else ''}"

# The web apps' user agent: Chrome on Android at the current Chrome stable
# major, set in WebAppMgr at each start (/etc/wam/plugins/conf.sh;
# docs/APP-RUNTIME.md, "The user agent").
IMAGE_INSTALL:append = " phoenix-wam-conf"

# settingsservice's description of picture.backlight (the brightness) and
# the *Priv methods for settings.management, without which it refuses the
# shell and Settings ("Access denied"): phoenix-settingsservice-conf.
IMAGE_INSTALL:append = " phoenix-settingsservice-conf"

# Hardware (docs/HARDWARE.md, "Hardware support and the Hardware app"):
# every open source kernel module the kernel was built with (the
# phoenix-hardware*.cfg fragments), loaded by modalias when the hardware is
# there; opkg and its database (webOS images keep "package-management"),
# which org.webosphoenix.hardware installs firmware and extra drivers with.
IMAGE_INSTALL:append = " kernel-modules opkg"

# Firmware (docs/HARDWARE.md, "Firmware in the image"; docs/LEGAL.md,
# "Firmware and drivers"): the redistributable firmware for common hardware,
# with its licence files, so it works out of the box; machines add their
# own (the Raspberry Pi 4's Wi-Fi and Bluetooth, MACHINE_EXTRA_RRECOMMENDS;
# phones' adaptation packages). phoenix-firmware-policy fails the image for
# firmware whose licence does not allow redistribution and lists the rest
# with its licences in /usr/share/phoenix/firmware/licences.json.
# PHOENIX_FIRMWARE_EXCLUDE: firmware packages to leave out (a small image);
# the Hardware app offers them.
IMAGE_INSTALL:append = " packagegroup-phoenix-firmware"
PHOENIX_FIRMWARE_EXCLUDE ?= ""
BAD_RECOMMENDATIONS:append = " ${PHOENIX_FIRMWARE_EXCLUDE}"
inherit phoenix-firmware-policy
