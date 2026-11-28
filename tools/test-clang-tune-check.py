#!/usr/bin/env python3
# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# scripts/clang-tune-check.py without bitbake: which -mcpu values it rejects,
# and that every meta-phoenix machine gets meta-phoenix's phoenix-clang-tune
# class (through include/phoenix-mobile.inc).
#
#   python3 tools/test-clang-tune-check.py

import glob
import importlib.util
import os
import re
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(REPO, "scripts", "clang-tune-check.py")
LAYER = os.path.join(REPO, "meta-phoenix")
spec = importlib.util.spec_from_file_location("clang_tune_check", SCRIPT)
ct = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ct)


class BigLittle(unittest.TestCase):
    def test_gcc_big_little_tune(self):
        # The PinePhone Pro's GCC tune (OE's tune-cortexa72-cortexa53.inc).
        arch = " -mcpu=cortex-a72.cortex-a53+crc -mbranch-protection=standard -fstack-protector-strong"
        self.assertEqual(ct.big_little(arch), ["cortex-a72.cortex-a53+crc"])
        self.assertEqual(ct.big_little("-mcpu=cortex-a76.cortex-a55+crypto"), ["cortex-a76.cortex-a55+crypto"])

    def test_one_cpu(self):
        self.assertEqual(ct.big_little(" -mcpu=cortex-a53+crc -mbranch-protection=standard"), [])
        self.assertEqual(ct.big_little("-mcpu=cortex-a55"), [])
        self.assertEqual(ct.big_little("-march=armv8-a+crc"), [])
        self.assertEqual(ct.big_little(""), [])
        self.assertEqual(ct.big_little(None), [])


class Machines(unittest.TestCase):
    def test_every_machine_inherits_the_class(self):
        inc = os.path.join(LAYER, "conf", "machine", "include", "phoenix-mobile.inc")
        with open(inc) as f:
            self.assertRegex(f.read(), r'(?m)^INHERIT \+= "phoenix-clang-tune"$')
        self.assertTrue(os.path.isfile(os.path.join(LAYER, "classes", "phoenix-clang-tune.bbclass")))
        machines = glob.glob(os.path.join(LAYER, "conf", "machine", "*.conf"))
        self.assertTrue(machines)
        for conf in machines:
            with open(conf) as f:
                text = f.read()
            with self.subTest(machine=os.path.basename(conf)):
                self.assertRegex(text, r"(?m)^require conf/machine/include/phoenix-mobile\.inc$")

    def test_class_uses_the_tunes_clang_choice(self):
        with open(os.path.join(LAYER, "classes", "phoenix-clang-tune.bbclass")) as f:
            text = f.read()
        self.assertIn("inherits_class('clang_libc', d)", text)
        self.assertIn("CPU_TUNE_ARG:toolchain-clang", text)
        self.assertTrue(re.search(r"d\.setVar\('CPU_TUNE_ARG', clang_tune\)", text))


if __name__ == "__main__":
    unittest.main()
