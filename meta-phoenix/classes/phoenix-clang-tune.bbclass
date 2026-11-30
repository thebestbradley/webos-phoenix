# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# Gives webOS's clang-built recipes the CPU tune clang accepts.
#
# LuneUI's clang_libc class (through clang_cmake: libpbnjson-clang,
# jsoncpp-clang, googletest-clang, wam-clang, the media -clang recipes; and
# webruntime-clang, chromium-stdlib) builds with clang but without OE's
# toolchain-clang override, so it gets GCC's tune flags. On a big.LITTLE tune
# that is -mcpu=BIG.LITTLE (the PinePhone Pro's cortex-a72.cortex-a53, the
# Fairphone 6's and Odin 2 Portal's cortex-a76.cortex-a55), which clang
# rejects:
#
#   clang++: error: unsupported argument 'cortex-a72.cortex-a53+crc' to option '-mcpu='
#
# and every such recipe's do_configure fails (the first PinePhone Pro build,
# 28 November 2026). OE's tune files already name clang's choice, the LITTLE
# core, as CPU_TUNE_ARG:toolchain-clang; this uses it for these recipes.
# Machines whose tune has no such override (the PineTab2's cortex-a55, the
# VM) are unchanged, and so are their task hashes.
#
# Inherited by every meta-phoenix machine (conf/machine/include/phoenix-mobile.inc);
# scripts/clang-tune-check.py checks the result at parse time.

#
# OE releases before wrynose (OSE's build-webos stack, scarthgap) name no
# clang choice: their big.LITTLE tunes write -mcpu=BIG.LITTLE straight into
# TUNE_CCARGS (tune-cortexa72-cortexa53.inc, tune-cortexa76-cortexa55.inc).
# There the class keeps the LITTLE core in the raw TUNE_CCARGS, the same
# choice wrynose's override makes; CI's parse job, on that stack, found it
# (webos-phoenix #151, 29 November 2026).

python __anonymous() {
    if not bb.data.inherits_class('clang_libc', d):
        return
    clang_tune = d.getVar('CPU_TUNE_ARG:toolchain-clang')
    if clang_tune:
        if clang_tune != d.getVar('CPU_TUNE_ARG'):
            d.setVar('CPU_TUNE_ARG', clang_tune)
        return
    import re
    arg = d.getVar('CPU_TUNE_ARG')
    if arg and '.' in arg:
        d.setVar('CPU_TUNE_ARG', arg.split('.')[-1])
    raw = d.getVar('TUNE_CCARGS', False) or ''
    fixed = re.sub(r'(-mcpu=)[A-Za-z0-9_-]+\.([A-Za-z0-9_-]+)', r'\1\2', raw)
    if fixed != raw:
        d.setVar('TUNE_CCARGS', fixed)
}
