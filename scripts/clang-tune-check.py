#!/usr/bin/env python3
# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# Check that webOS's clang-built recipes get a -mcpu clang accepts, for one
# MACHINE, without building anything.
#
#   scripts/clang-tune-check.py          inside a build environment
#
# LuneUI's clang_libc class (clang_cmake's recipes, webruntime-clang) builds
# with clang but with GCC's tune flags. A big.LITTLE tune's
# -mcpu=cortex-a72.cortex-a53 is GCC-only, and clang stops at do_configure:
# on 28 November 2026 the first PinePhone Pro build lost libpbnjson-clang,
# jsoncpp-clang, googletest-clang and media-resource-calculator-clang this
# way, seven hours in. meta-phoenix's phoenix-clang-tune class fixes it; this
# parses those recipes with the machine's configuration and checks every
# -mcpu= in TARGET_CC_ARCH names one CPU.
#
# Exit status: 0 when every recipe is fine, 1 when one is not, 2 when bitbake
# is not on PATH.

import os
import re
import shutil
import sys

# The recipes LuneUI builds with clang_libc on 28 November 2026, for a
# bitbake whose recipe list does not say what each inherits.
KNOWN = ["libpbnjson-clang", "jsoncpp-clang", "googletest-clang", "wam-clang",
         "media-resource-calculator-clang", "webruntime-clang"]
MCPU = re.compile(r"(?:^|\s)-mcpu=(\S+)")


def big_little(target_cc_arch):
    """The -mcpu= values in TARGET_CC_ARCH that name two CPUs (BIG.LITTLE)."""
    return [c for c in MCPU.findall(target_cc_arch or "") if "." in c.split("+")[0]]


def clang_recipes(tinfoil):
    try:
        found = sorted({r.pn for r in tinfoil.all_recipes()
                        if "clang_libc" in (os.path.basename(c).removesuffix(".bbclass") for c in r.inherits())})
    except Exception:  # an older tinfoil
        found = []
    return found or KNOWN


def main():
    bitbake = shutil.which("bitbake")
    if not bitbake:
        print("error: no bitbake on PATH; run this inside a build environment", file=sys.stderr)
        return 2
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.realpath(bitbake))), "lib"))
    import bb.tinfoil  # noqa: E402  (bitbake's own library, found above)

    bad = 0
    with bb.tinfoil.Tinfoil() as tinfoil:
        tinfoil.prepare(config_only=False, quiet=2)
        machine = tinfoil.config_data.getVar("MACHINE") or os.environ.get("MACHINE", "?")
        for pn in clang_recipes(tinfoil):
            try:
                d = tinfoil.parse_recipe(pn)
            except Exception as e:  # not buildable for this machine
                print(f"{machine}: {pn}: skipped ({str(e).splitlines()[0] if str(e) else type(e).__name__})")
                continue
            cpus = MCPU.findall(d.getVar("TARGET_CC_ARCH") or "")
            wrong = big_little(d.getVar("TARGET_CC_ARCH"))
            if wrong:
                bad += 1
                print(f"{machine}: {pn}: -mcpu={wrong[0]} is a GCC big.LITTLE tune clang rejects "
                      f"(meta-phoenix/classes/phoenix-clang-tune.bbclass)")
            else:
                print(f"{machine}: {pn}: ok ({' '.join('-mcpu=' + c for c in cpus) or 'no -mcpu'})")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
