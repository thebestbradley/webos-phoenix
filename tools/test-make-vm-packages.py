#!/usr/bin/env python3
# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0
#
# scripts/make-vm-packages.sh (docs/VIRTUALIZATION.md): every target, for an
# arm64 and an x86-64 disk, from a stand-in disk. Each converted disk is
# checked by qemu-img and compared with the source block for block; each
# hypervisor's config is parsed and held to the disk it names, the firmware
# (EFI), the controller the kernel has built in (phoenix-vm-hypervisors.cfg)
# and the disk's architecture; the OVA's tar order, manifest and OVF; the
# libvirt domain against libvirt's schema where virt-xml-validate is there;
# the shell scripts with sh -n; SHA256SUMS; --dry-run writes nothing.
#
#   python3 tools/test-make-vm-packages.py
#   python3 tools/test-make-vm-packages.py --boot DISK.wic --arch arm64|x86-64
#                                         [--targets T,T] [--timeout S]
#
# --boot makes each target from DISK (any UEFI-bootable disk; the image's
# .wic, or a stand-in such as Debian's nocloud image as raw) and starts its
# converted disk under QEMU with UEFI firmware (AAVMF or OVMF, from
# qemu-efi-aarch64 / ovmf) on the controller that target's config gives it
# (NVMe for VMware, AHCI for Parallels (not booted on arm64: AAVMF has no AHCI
# driver) and the OVA (NVMe on arm64), virtio-scsi for
# VirtualBox and Proxmox, virtio-blk for libvirt and raw; Hyper-V's storvsc
# has no QEMU model, so its VHDX goes on virtio-blk), until the serial
# console shows getty's login prompt; emergency or rescue mode, a kernel
# panic, QEMU exiting or --timeout fail it (boot_state). One target at a
# time, deleted after its boot.

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import xml.etree.ElementTree as ET

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAKE = os.path.join(REPO, "scripts", "make-vm-packages.sh")
QEMU_IMG = os.environ.get("PHOENIX_QEMU_IMG", "qemu-img")
ALL = ["vmware", "ova", "virtualbox", "parallels", "libvirt", "proxmox", "hyperv", "raw"]
failures = []
checks = 0


def check(name, ok, detail=""):
    global checks
    checks += 1
    if not ok:
        failures.append(name)
        print("FAIL %s%s" % (name, (": " + detail) if detail else ""))
    return ok


def run(cmd, **kw):
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, **kw)


def make(disk, out, arch, targets=(), extra=()):
    return run(["sh", MAKE, "--disk", disk, "--arch", arch, "--name", "t", "--out", out, *extra, *targets])


def img_info(path, fmt=None):
    r = run([QEMU_IMG, "info", "--output=json"] + (["-f", fmt] if fmt else []) + [path])
    return json.loads(r.stdout) if r.returncode == 0 else {}


def same(src, fmt, out, name):
    """qemu-img check (where the format has one) and compare with the source."""
    info = img_info(out, fmt)
    check(name + ": format", info.get("format") == fmt, str(info.get("format")))
    check(name + ": size", info.get("virtual-size") == os.path.getsize(src),
          "%s vs %s" % (info.get("virtual-size"), os.path.getsize(src)))
    if fmt != "raw":
        r = run([QEMU_IMG, "check", "-f", fmt, out])
        check(name + ": qemu-img check", r.returncode == 0, r.stdout.strip()[-300:])
    r = run([QEMU_IMG, "compare", "-f", "raw", "-F", fmt, src, out])
    check(name + ": same blocks as the source", r.returncode == 0, r.stdout.strip()[-300:])
    return info


def sh_ok(path, name):
    r = run(["sh", "-n", path])
    check(name + ": sh -n", r.returncode == 0, r.stdout)
    check(name + ": executable", os.access(path, os.X_OK))


def standin(path, size=64 << 20):
    """A disk with data in a few places and holes between: what a
    conversion must keep, block for block."""
    with open(path, "wb") as f:
        f.truncate(size)
        for off in (0, 1 << 20, 17 << 20 | 4096, size - 65536):
            f.seek(off)
            f.write(hashlib.sha256(str(off).encode()).digest() * 2048)


def vmx(path):
    d = {}
    for line in open(path, encoding="utf-8"):
        m = re.match(r'^([A-Za-z0-9_.:]+) = "(.*)"$', line.rstrip("\n"))
        if check("vmx: line %r" % line.strip(), bool(m)):
            d[m.group(1)] = m.group(2)
    return d


def test_packages(tmp, arch):
    disk = os.path.join(tmp, "disk-%s.wic" % arch)
    standin(disk)
    out = os.path.join(tmp, "out-" + arch)
    r = make(disk, out, arch)
    if not check("%s: make-vm-packages runs" % arch, r.returncode == 0, r.stdout[-800:]):
        return
    A = arch

    # VMware
    p = os.path.join(out, "Phoenix-t-vmware.vmwarevm")
    info = same(disk, "vmdk", os.path.join(p, "phoenix.vmdk"), A + " vmware")
    check(A + " vmware: monolithic sparse",
          info.get("format-specific", {}).get("data", {}).get("create-type") == "monolithicSparse")
    v = vmx(os.path.join(p, "phoenix.vmx"))
    check(A + " vmware: EFI", v.get("firmware") == "efi")
    check(A + " vmware: no Secure Boot", v.get("uefi.secureBoot.enabled") == "FALSE")
    check(A + " vmware: the disk on NVMe", v.get("nvme0:0.fileName") == "phoenix.vmdk" and v.get("nvme0.present") == "TRUE")
    check(A + " vmware: guest type", v.get("guestOS") == ("arm-other6xlinux-64" if arch == "arm64" else "other6xlinux-64"),
          v.get("guestOS", ""))

    # OVA
    ova = os.path.join(out, "Phoenix-t.ova")
    with tarfile.open(ova) as t:
        names = t.getnames()
        check(A + " ova: the OVF first, then the manifest, then the disk",
              names == ["Phoenix-t.ovf", "Phoenix-t.mf", "phoenix-disk1.vmdk"], str(names))
        check(A + " ova: ustar", all(m.isfile() and len(m.name) < 100 for m in t.getmembers()))
        ovf = t.extractfile("Phoenix-t.ovf").read()
        mf = t.extractfile("Phoenix-t.mf").read().decode()
        vmdk = os.path.join(tmp, "ova-%s.vmdk" % arch)
        with open(vmdk, "wb") as f:
            shutil.copyfileobj(t.extractfile("phoenix-disk1.vmdk"), f)
    want = {"Phoenix-t.ovf": hashlib.sha256(ovf).hexdigest(),
            "phoenix-disk1.vmdk": hashlib.sha256(open(vmdk, "rb").read()).hexdigest()}
    got = dict(re.findall(r"^SHA256\(([^)]+)\)= ([0-9a-f]{64})$", mf, re.M))
    check(A + " ova: the manifest's SHA256s", got == want, mf)
    ns = {"o": "http://schemas.dmtf.org/ovf/envelope/1",
          "rasd": "http://schemas.dmtf.org/wbem/wscim/1/cim-schema/2/CIM_ResourceAllocationSettingData",
          "vmw": "http://www.vmware.com/schema/ovf"}
    O = "{%s}" % ns["o"]
    env = ET.fromstring(ovf)
    fi = env.find("o:References/o:File", ns)
    check(A + " ova: References name the disk with its size",
          fi.get(O + "href") == "phoenix-disk1.vmdk" and int(fi.get(O + "size")) == os.path.getsize(vmdk))
    dk = env.find("o:DiskSection/o:Disk", ns)
    check(A + " ova: the disk's capacity", int(dk.get(O + "capacity")) == os.path.getsize(disk)
          and dk.get(O + "fileRef") == fi.get(O + "id"))
    check(A + " ova: stream-optimized", dk.get(O + "format").endswith("#streamOptimized"))
    items = env.findall("o:VirtualSystem/o:VirtualHardwareSection/o:Item", ns)
    by = {}
    for it in items:
        by.setdefault(it.find("rasd:ResourceType", ns).text, []).append(it)
    ids = [it.find("rasd:InstanceID", ns).text for it in items]
    check(A + " ova: InstanceIDs unique", len(ids) == len(set(ids)))
    ctl = by.get("20", [None])[0]
    check(A + " ova: the controller (AHCI; NVMe for arm64, whose UEFI has no AHCI)", ctl is not None and
          ctl.find("rasd:ResourceSubType", ns).text == ("vmware.nvme.controller" if arch == "arm64" else "AHCI"))
    hd = by.get("17", [None])[0]
    check(A + " ova: the disk on it", hd is not None and hd.find("rasd:Parent", ns).text == ctl.find("rasd:InstanceID", ns).text
          and hd.find("rasd:HostResource", ns).text == "ovf:/disk/" + dk.get(O + "diskId"))
    check(A + " ova: CPUs and memory", by["3"][0].find("rasd:VirtualQuantity", ns).text == "4"
          and by["4"][0].find("rasd:VirtualQuantity", ns).text == "4096")
    fw = [c.get("{%s}value" % ns["vmw"]) for c in env.iter("{%s}Config" % ns["vmw"]) if c.get("{%s}key" % ns["vmw"]) == "firmware"]
    check(A + " ova: EFI", fw == ["efi"])
    info = same(disk, "vmdk", vmdk, A + " ova")
    check(A + " ova: VMDK stream-optimized",
          info.get("format-specific", {}).get("data", {}).get("create-type") == "streamOptimized")
    os.remove(vmdk)

    # VirtualBox
    p = os.path.join(out, "Phoenix-t-virtualbox")
    same(disk, "vdi", os.path.join(p, "phoenix.vdi"), A + " virtualbox")
    s = os.path.join(p, "install-virtualbox.sh")
    sh_ok(s, A + " virtualbox")
    txt = open(s).read()
    check(A + " virtualbox: platform", ("--platform-architecture " + ("arm" if arch == "arm64" else "x86")) in txt)
    check(A + " virtualbox: EFI, virtio-scsi", "--firmware efi" in txt and "--add virtio" in txt)
    check(A + " virtualbox: a COM1 port only on x86", ("--uart1" in txt) == (arch == "x86-64"))

    # Parallels
    p = os.path.join(out, "Phoenix-t-parallels")
    hdd = os.path.join(p, "phoenix.hdd")
    dd = ET.parse(os.path.join(hdd, "DiskDescriptor.xml")).getroot()
    sectors = int(dd.findtext("Disk_Parameters/Disk_size"))
    check(A + " parallels: the descriptor's size", sectors * 512 == os.path.getsize(disk))
    check(A + " parallels: its geometry", int(dd.findtext("Disk_Parameters/Cylinders")) == sectors // (16 * 32))
    check(A + " parallels: one storage over the disk", dd.findtext("StorageData/Storage/End") == str(sectors))
    guid = dd.findtext("StorageData/Storage/Image/GUID")
    check(A + " parallels: the image is the top snapshot", guid == dd.findtext("Snapshots/Shot/GUID"))
    hds = dd.findtext("StorageData/Storage/Image/File")
    check(A + " parallels: the image beside it", os.listdir(hdd) == sorted(["DiskDescriptor.xml", hds]) or
          sorted(os.listdir(hdd)) == sorted(["DiskDescriptor.xml", hds]))
    same(disk, "parallels", os.path.join(hdd, hds), A + " parallels")
    sh_ok(os.path.join(p, "install-parallels.sh"), A + " parallels")
    txt = open(os.path.join(p, "install-parallels.sh")).read()
    check(A + " parallels: EFI, SATA", "--efi-boot on" in txt and "--iface sata" in txt)

    # libvirt
    p = os.path.join(out, "Phoenix-t-libvirt")
    same(disk, "qcow2", os.path.join(p, "phoenix.qcow2"), A + " libvirt")
    x = open(os.path.join(p, "phoenix.xml")).read().replace("@DISK@", "/var/lib/libvirt/images/phoenix-t.qcow2")
    dom = ET.fromstring(x)
    ty = dom.find("os/type")
    check(A + " libvirt: arch and machine", (ty.get("arch"), ty.get("machine")) ==
          (("aarch64", "virt") if arch == "arm64" else ("x86_64", "q35")))
    check(A + " libvirt: EFI", dom.find("os").get("firmware") == "efi")
    check(A + " libvirt: virtio-blk", dom.find("devices/disk/target").get("bus") == "virtio")
    if shutil.which("virt-xml-validate"):
        f = os.path.join(tmp, "dom-%s.xml" % arch)
        open(f, "w").write(x)
        r = run(["virt-xml-validate", f, "domain"])
        check(A + " libvirt: libvirt's domain schema", r.returncode == 0, r.stdout)
    sh_ok(os.path.join(p, "install.sh"), A + " libvirt")

    # Proxmox
    p = os.path.join(out, "Phoenix-t-proxmox")
    same(disk, "qcow2", os.path.join(p, "phoenix.qcow2"), A + " proxmox")
    s = os.path.join(p, "install-proxmox.sh")
    sh_ok(s, A + " proxmox")
    txt = open(s).read()
    check(A + " proxmox: OVMF, virtio-scsi, the disk imported",
          "--bios ovmf" in txt and "virtio-scsi-pci" in txt and "import-from=" in txt)
    check(A + " proxmox: the architecture", ("--arch aarch64" in txt) == (arch == "arm64") and
          ("--machine q35" in txt) == (arch == "x86-64"))

    # Hyper-V
    p = os.path.join(out, "Phoenix-t-hyperv")
    info = same(disk, "vhdx", os.path.join(p, "phoenix.vhdx"), A + " hyperv")
    txt = open(os.path.join(p, "Install-Phoenix.ps1")).read()
    check(A + " hyperv: Generation 2, Secure Boot off", "-Generation 2" in txt and "-EnableSecureBoot Off" in txt)

    # raw
    same(disk, "raw", os.path.join(out, "Phoenix-t-raw", "disk.img"), A + " raw")

    # SHA256SUMS: every file made, each sum right
    lines = open(os.path.join(out, "SHA256SUMS")).read().split("\n")
    sums = dict((l.split("  ", 1)[1], l.split("  ", 1)[0]) for l in lines if l)
    made = sorted(os.path.relpath(os.path.join(d, f), out) for d, _, fs in os.walk(out) for f in fs if f != "SHA256SUMS")
    check(A + " SHA256SUMS: every file", sorted(sums) == made, "%s vs %s" % (sorted(sums), made))
    bad = [f for f, h in sums.items() if hashlib.sha256(open(os.path.join(out, f), "rb").read()).hexdigest() != h]
    check(A + " SHA256SUMS: right", not bad, str(bad))

    # Again without --force: refused, nothing changed; with it: made anew
    r = make(disk, out, arch, ["vmware"])
    check(A + " a package already there is refused", r.returncode != 0 and "--force" in r.stdout)
    r = make(disk, out, arch, ["vmware", "ova"], ["--force"])
    check(A + " --force makes it anew", r.returncode == 0, r.stdout[-400:])
    shutil.rmtree(out)


# ---- Each package's devices: what its VM software offers on that host CPU, and
# what the VM kernel drives. A value not in its cell fails. -----------------------

# Sources, cited by key in ALLOWED.
DOCS = {
    "fusion-arm": "Broadcom KB 315602, Arm guests in Fusion on Apple silicon: UEFI required, NVMe recommended, "
                  "SATA supported, SCSI not recommended, vmxnet3 the recommended NIC, vmwgfx from 5.19",
    "vmware-x86": "VMware's x86 Linux guests: NVMe/SATA, e1000e, SVGA (vmwgfx), EFI",
    "prl-arm": "Parallels KB 128914 (Apple silicon): NVMe disk controller support unsupported",
    "prlctl-hdd": "Parallels Desktop CLI, virtual hard drive: --iface <ide | scsi | sata> (no nvme)",
    "prlctl-net": "Parallels Desktop CLI, virtual network adapter: --adapter-type <virtio | e1000 | e1000e | rtl>",
    "vbox-arm": "VirtualBox PlatformPropertiesImpl.cpp, PlatformArchitecture_ARM: buses SATA, SCSI, SAS, USB, "
                "PCIe, VirtioSCSI; NICs I825xx, Virtio, UsbNet; graphics QemuRamFB, VBoxSVGA, VMSVGA; firmware EFI*",
    "vbox-x86": "VirtualBox PlatformPropertiesImpl.cpp, PlatformArchitecture_x86: VirtioSCSI, Virtio NIC, VMSVGA, EFI",
    "vbox-cli": "VBoxManageStorageController.cpp: --add virtio (or virtio-scsi) is StorageBus_VirtioSCSI",
    "hyperv": "Hyper-V Generation 2 (the only one on Windows on Arm): UEFI, the VHDX on synthetic SCSI, "
              "synthetic NIC and video",
    "qemu": "QEMU/KVM (libvirt, Proxmox): virtio-blk, virtio-scsi-pci, virtio-net, virtio-gpu, OVMF/AAVMF",
}
# (target, arch) -> {setting: (allowed values, source)}
_VMW_ARM = {"disk": ({"nvme", "sata"}, "fusion-arm"), "nic": ({"vmxnet3"}, "fusion-arm"),
            "display": ({"svga"}, "fusion-arm"), "firmware": ({"efi"}, "fusion-arm"),
            "guest": ({"arm-other6xlinux-64"}, "fusion-arm")}
_VMW_X86 = {"disk": ({"nvme", "sata"}, "vmware-x86"), "nic": ({"e1000e", "vmxnet3"}, "vmware-x86"),
            "display": ({"svga"}, "vmware-x86"), "firmware": ({"efi"}, "vmware-x86"),
            "guest": ({"other6xlinux-64"}, "vmware-x86")}
_PRL = {"disk": ({"sata"}, "prl-arm, prlctl-hdd"), "nic": ({"virtio"}, "prlctl-net"),
        "display": ({"default"}, "prlctl (no video device option)"), "firmware": ({"efi"}, "prlctl --efi-boot"),
        "guest": ({"linux"}, "prlctl create --distribution")}
_QEMU = lambda disk: {"disk": ({disk}, "qemu"), "nic": ({"virtio"}, "qemu"), "display": ({"virtio-gpu"}, "qemu"),
                      "firmware": ({"efi"}, "qemu"), "guest": ({"linux"}, "qemu")}
_HYPERV = {"disk": ({"storvsc"}, "hyperv"), "nic": ({"netvsc"}, "hyperv"), "display": ({"hyperv"}, "hyperv"),
           "firmware": ({"efi"}, "hyperv"), "guest": ({"gen2"}, "hyperv")}
ALLOWED = {
    ("vmware", "arm64"): _VMW_ARM, ("vmware", "x86-64"): _VMW_X86,
    # The arm64 OVA's importers are VMware's Arm hosts; its UEFI under QEMU has no AHCI (make-ova.py).
    ("ova", "arm64"): dict(_VMW_ARM, disk=({"nvme"}, "fusion-arm, make-ova.py")),
    ("ova", "x86-64"): dict(_VMW_X86, disk=({"sata"}, "vmware-x86 (AHCI: every importer)")),
    ("virtualbox", "arm64"): {"disk": ({"virtio-scsi"}, "vbox-arm, vbox-cli"), "nic": ({"virtio"}, "vbox-arm"),
                              "display": ({"vmsvga"}, "vbox-arm"), "firmware": ({"efi"}, "vbox-arm"),
                              "guest": ({"Linux_arm64"}, "VirtualBox Global.cpp: Other Linux (ARM 64-bit)")},
    ("virtualbox", "x86-64"): {"disk": ({"virtio-scsi"}, "vbox-x86, vbox-cli"), "nic": ({"virtio"}, "vbox-x86"),
                               "display": ({"vmsvga"}, "vbox-x86"), "firmware": ({"efi"}, "vbox-x86"),
                               "guest": ({"Linux_64"}, "VirtualBox Global.cpp: Other Linux (64-bit)")},
    ("parallels", "arm64"): _PRL, ("parallels", "x86-64"): _PRL,
    ("libvirt", "arm64"): _QEMU("virtio-blk"), ("libvirt", "x86-64"): _QEMU("virtio-blk"),
    ("proxmox", "arm64"): _QEMU("virtio-scsi"), ("proxmox", "x86-64"): _QEMU("virtio-scsi"),
    ("hyperv", "arm64"): _HYPERV, ("hyperv", "x86-64"): _HYPERV,
}
# The device -> the kernel option that drives it. The root's disk must be built in
# (no initramfs: phoenix-vm.cfg); the rest may be modules.
DRIVER = {
    "disk": {"nvme": "BLK_DEV_NVME", "sata": "SATA_AHCI", "virtio-scsi": "SCSI_VIRTIO",
             "virtio-blk": "VIRTIO_BLK", "storvsc": "HYPERV_STORAGE"},
    "nic": {"e1000e": "E1000E", "vmxnet3": "VMXNET3", "virtio": "VIRTIO_NET", "netvsc": "HYPERV_NET"},
    "display": {"svga": "DRM_VMWGFX", "vmsvga": "DRM_VMWGFX", "virtio-gpu": "DRM_VIRTIO_GPU",
                "hyperv": "DRM_HYPERV", "default": "DRM_SIMPLEDRM"},
}
KCONFIG = [os.path.join(REPO, "meta-phoenix", "recipes-kernel", "linux", "files", f)
           for f in ("phoenix-vm.cfg", "phoenix-vm-hypervisors.cfg")]


def kconfig():
    k = {}
    for f in KCONFIG:
        for line in open(f):
            m = re.match(r"^CONFIG_(\w+)=(\S+)", line)
            if m:
                k[m.group(1)] = m.group(2)
    return k


def arg(txt, flag):
    m = re.search(re.escape(flag) + r"[ =]([^ \\\n]+)", txt)
    return m.group(1).strip("'\"") if m else None


def settings(out, target):
    # What each package's config gives its VM: {disk, nic, display, firmware, guest}.
    if target == "vmware":
        v = vmx(os.path.join(out, "Phoenix-t-vmware.vmwarevm", "phoenix.vmx"))
        disk = next((b for b in ("nvme", "sata", "scsi", "ide") if v.get(b + "0:0.fileName") == "phoenix.vmdk"), None)
        return {"disk": disk, "nic": v.get("ethernet0.virtualDev"),
                "display": "svga" if v.get("svga.present") == "TRUE" else None,
                "firmware": v.get("firmware"), "guest": v.get("guestOS")}
    if target == "ova":
        ns = {"o": "http://schemas.dmtf.org/ovf/envelope/1",
              "rasd": "http://schemas.dmtf.org/wbem/wscim/1/cim-schema/2/CIM_ResourceAllocationSettingData"}
        vmw = "{http://www.vmware.com/schema/ovf}"
        with tarfile.open(os.path.join(out, "Phoenix-t.ova")) as t:
            env = ET.fromstring(t.extractfile("Phoenix-t.ovf").read())
        sub = {}
        for it in env.findall("o:VirtualSystem/o:VirtualHardwareSection/o:Item", ns):
            st = it.find("rasd:ResourceSubType", ns)
            sub.setdefault(it.find("rasd:ResourceType", ns).text, st.text if st is not None else None)
        cfg = {c.get(vmw + "key"): c.get(vmw + "value") for c in env.iter(vmw + "Config")}
        return {"disk": {"vmware.nvme.controller": "nvme", "AHCI": "sata"}.get(sub.get("20"), sub.get("20")),
                "nic": (sub.get("10") or "").lower() or None, "display": "svga",  # VMware's VMs always have SVGA
                "firmware": cfg.get("firmware"),
                "guest": env.find("o:VirtualSystem/o:OperatingSystemSection", ns).get(vmw + "osType")}
    if target == "virtualbox":
        txt = open(os.path.join(out, "Phoenix-t-virtualbox", "install-virtualbox.sh")).read()
        add = arg(txt, "--add")
        return {"disk": {"virtio": "virtio-scsi", "virtio-scsi": "virtio-scsi", "pcie": "nvme"}.get(add, add),
                "nic": arg(txt, "--nictype1"), "display": arg(txt, "--graphicscontroller"),
                "firmware": arg(txt, "--firmware"), "guest": arg(txt, "--ostype")}
    if target == "parallels":
        txt = open(os.path.join(out, "Phoenix-t-parallels", "install-parallels.sh")).read()
        return {"disk": arg(txt, "--iface"), "nic": arg(txt, "--adapter-type"), "display": "default",
                "firmware": "efi" if arg(txt, "--efi-boot") == "on" else None, "guest": arg(txt, "--distribution")}
    if target == "libvirt":
        dom = ET.fromstring(open(os.path.join(out, "Phoenix-t-libvirt", "phoenix.xml")).read())
        bus = dom.find("devices/disk/target").get("bus")
        video = dom.find("devices/video/model").get("type")
        return {"disk": {"virtio": "virtio-blk"}.get(bus, bus), "nic": dom.find("devices/interface/model").get("type"),
                "display": {"virtio": "virtio-gpu"}.get(video, video), "firmware": dom.find("os").get("firmware"),
                "guest": "linux" if dom.find("os/type").text == "hvm" else None}
    if target == "proxmox":
        txt = open(os.path.join(out, "Phoenix-t-proxmox", "install-proxmox.sh")).read()
        disk = "virtio-scsi" if arg(txt, "--scsihw") == "virtio-scsi-pci" and "--scsi0 " in txt else arg(txt, "--scsihw")
        vga = arg(txt, "--vga")
        return {"disk": disk, "nic": (arg(txt, "--net0") or "").split(",")[0] or None,
                "display": {"virtio": "virtio-gpu"}.get(vga, vga),
                "firmware": "efi" if arg(txt, "--bios") == "ovmf" else arg(txt, "--bios"),
                "guest": "linux" if arg(txt, "--ostype") == "l26" else arg(txt, "--ostype")}
    if target == "hyperv":
        txt = open(os.path.join(out, "Phoenix-t-hyperv", "Install-Phoenix.ps1")).read()
        gen2 = arg(txt, "-Generation") == "2"
        # Generation 2: the -VHDPath disk on its synthetic SCSI controller, a synthetic
        # NIC on -SwitchName, synthetic video, UEFI. A legacy adapter would be named.
        return {"disk": "storvsc" if gen2 else "ide", "nic": "netvsc" if "-IsLegacy" not in txt else "legacy",
                "display": "hyperv", "firmware": "efi" if gen2 else "bios", "guest": "gen2" if gen2 else "gen1"}
    raise KeyError(target)


def test_device_matrix(tmp):
    k = kconfig()
    for arch in ("arm64", "x86-64"):
        disk = os.path.join(tmp, "matrix-%s.wic" % arch)
        standin(disk)
        out = os.path.join(tmp, "matrix-" + arch)
        targets = sorted(t for t, a in ALLOWED if a == arch)
        r = make(disk, out, arch, targets)
        if not check("matrix %s: made" % arch, r.returncode == 0, r.stdout[-400:]):
            continue
        for t in targets:
            got = settings(out, t)
            for key, (allowed, src) in ALLOWED[(t, arch)].items():
                check("matrix %s %s: %s %r is what it supports" % (t, arch, key, got[key]), got[key] in allowed,
                      "allowed %s (%s)" % (sorted(allowed), src))
                opt = DRIVER.get(key, {}).get(got[key])
                if key in DRIVER:
                    want = ("y",) if key == "disk" else ("y", "m")
                    check("matrix %s %s: the kernel drives %s %r" % (t, arch, key, got[key]),
                          opt is not None and k.get(opt) in want,
                          "CONFIG_%s=%s in %s, want %s" % (opt, k.get(opt), "phoenix-vm*.cfg", "|".join(want)))
        shutil.rmtree(out)
        os.remove(disk)


def test_cli(tmp):
    disk = os.path.join(tmp, "phoenix-vm-x86-64.wic")
    standin(disk, 4 << 20)
    out = os.path.join(tmp, "dry")
    r = run(["sh", MAKE, "--disk", disk, "--out", out, "--dry-run"])
    check("dry run: succeeds", r.returncode == 0, r.stdout[-400:])
    check("dry run: writes nothing", not os.path.exists(out))
    check("dry run: names every target", all(("Phoenix-phoenix-" + t) in r.stdout or (t == "ova" and "Phoenix-phoenix.ova" in r.stdout)
                                             for t in ALL), r.stdout[:600])
    check("the architecture from the name", "x86-64" in r.stdout and "other6xlinux-64" in r.stdout
          and "arm-other6xlinux-64" not in r.stdout)
    r = run(["sh", MAKE, "--disk", disk, "nosuch"])
    check("an unknown target is refused", r.returncode != 0 and "unknown target" in r.stdout)
    r = run(["sh", MAKE, "--disk", os.path.join(tmp, "missing.wic")])
    check("a missing disk is refused", r.returncode != 0 and "no disk" in r.stdout)
    r = run(["sh", MAKE, "--disk", disk, "--arch", "riscv64"])
    check("an unknown architecture is refused", r.returncode != 0)
    r = run(["sh", MAKE, "--help"])
    check("--help is the header", r.returncode == 0 and "TARGET" in r.stdout and "qemu-img" in r.stdout
          and "set -eu" not in r.stdout)


# ---- --boot: each converted disk under QEMU with UEFI ----------------------------

def host_accel(arch, system=None, machine=None, kvm="/dev/kvm"):
    """The accelerator QEMU can use for a guest of `arch` on this host:
    "hvf" (macOS on Apple Silicon, arm64 guests), "kvm" (Linux, same
    machine type, /dev/kvm readable and writable) or "tcg"."""
    import platform
    system = system or platform.system()
    machine = (machine or platform.machine()).lower()
    native = {"arm64": ("arm64", "aarch64"), "x86-64": ("x86_64", "amd64")}[arch]
    if machine not in native:
        return "tcg"
    if system == "Darwin":
        return "hvf" if arch == "arm64" else "tcg"
    if system == "Linux" and os.access(kvm, os.R_OK | os.W_OK):
        return "kvm"
    return "tcg"


FIRMWARE = {
    "arm64": ("qemu-system-aarch64", ["/usr/share/AAVMF/AAVMF_CODE.no-secboot.fd", "/usr/share/AAVMF/AAVMF_CODE.fd",
                                       "/opt/homebrew/share/qemu/edk2-aarch64-code.fd", "/usr/local/share/qemu/edk2-aarch64-code.fd"]),
    "x86-64": ("qemu-system-x86_64", ["/usr/share/OVMF/OVMF_CODE_4M.fd", "/usr/share/OVMF/OVMF_CODE.fd",
                                      "/opt/homebrew/share/qemu/edk2-x86_64-code.fd"]),
}
# target: (the converted disk in its package, its format, QEMU's controller)
BOOT = {
    "vmware": ("Phoenix-t-vmware.vmwarevm/phoenix.vmdk", "vmdk", "nvme"),
    "ova": (None, "vmdk", "ahci"),  # nvme for arm64: boot() below
    "virtualbox": ("Phoenix-t-virtualbox/phoenix.vdi", "vdi", "virtio-scsi"),
    "parallels": (None, "parallels", "ahci"),  # not on arm64: boot() below
    "libvirt": ("Phoenix-t-libvirt/phoenix.qcow2", "qcow2", "virtio-blk"),
    "proxmox": ("Phoenix-t-proxmox/phoenix.qcow2", "qcow2", "virtio-scsi"),
    "hyperv": ("Phoenix-t-hyperv/phoenix.vhdx", "vhdx", "virtio-blk"),
    "raw": ("Phoenix-t-raw/disk.img", "raw", "virtio-blk"),
}


# A boot that cannot come up: systemd's emergency and rescue shells (the
# texts of its emergency.service and rescue.service) and the kernel's panic, which panic=10 (phoenix-ab-grub.cfg) turns
# into a reboot back into GRUB.
BOOT_FAILED = [
    ("emergency mode", re.compile(r"You are in emergency mode|Entering emergency mode")),
    ("rescue mode", re.compile(r"You are in rescue mode")),
    ("a kernel panic", re.compile(r"Kernel panic - not syncing")),
]
# getty's prompt, "<hostname> login: ", at the end of a line. Only a getty
# means userspace came up: GRUB's "webOS Phoenix: slot" line and systemd's
# first "Reached target" both come long before it, and an image that then
# drops into emergency mode prints them too.
LOGIN = re.compile(r"^\S+ login: *$", re.M)


def boot_state(log):
    # (True, why) once booted, (False, why) once it cannot, (None, "") while booting.
    for why, pat in BOOT_FAILED:
        if pat.search(log):
            return False, why
    if LOGIN.search(log):
        return True, "a login prompt"
    return None, ""


def test_boot_state():
    # What --boot counts as a boot, on serial consoles as the image writes them.
    grub = "webOS Phoenix: slot A (A_OK=1 A_TRY=0 B_OK=1 B_TRY=0 ORDER=A B)\n"
    early = grub + "[  OK  ] Reached target Slice Units.\n[  OK  ] Reached target Swaps.\n"
    cases = [
        ("GRUB and an early target only: still booting", early, None),
        ("the image's getty on the serial console", early + "\nwebOS Phoenix 1.0 phoenix-vm-arm64 ttyAMA0\n\nphoenix-vm-arm64 login: ", True),
        ("Debian's getty", "\nDebian GNU/Linux 12 localhost ttyS0\n\nlocalhost login: ", True),
        ("emergency mode after the targets", early + "[  OK  ] Reached target Local File Systems.\n"
         "You are in emergency mode. After logging in, type \"journalctl -xb\" to view\n"
         "Give root password for maintenance\n(or press Control-D to continue): ", False),
        ("emergency mode, the root account locked", early + "Entering emergency mode. Exit the shell to continue.\n"
         "Cannot open access to console, the root account is locked.\n", False),
        ("rescue mode", early + "You are in rescue mode. After logging in, type \"journalctl -xb\"\n", False),
        ("a kernel panic (panic=10 reboots into GRUB)", grub + "[    2.1] Kernel panic - not syncing: VFS: Unable to mount root fs\n"
         "[    2.1] Rebooting in 10 seconds..\n" + grub, False),
        ("a panic after a login prompt", early + "phoenix-vm-arm64 login: \n[   90.0] Kernel panic - not syncing: Attempted to kill init!\n", False),
        ("\"Last login:\" is not a prompt", early + "Last login: Sat Nov 28 10:00:00 2026\n", None),
        ("nothing yet", "", None),
    ]
    for name, log, want in cases:
        got, why = boot_state(log)
        check("boot_state: %s" % name, got is want, "got %r (%s), want %r" % (got, why, want))


def boot(disk, arch, targets, timeout, keep):
    qemu, fws = FIRMWARE[arch]
    fw = next((f for f in fws if os.path.exists(f)), None)
    if not check("boot: UEFI firmware for " + arch, fw is not None, "install qemu-efi-aarch64 / ovmf"):
        return
    work = tempfile.mkdtemp(prefix="vmboot-", dir=os.path.dirname(os.path.abspath(disk)))
    results = []
    try:
        for t in targets:
            out = os.path.join(work, t)
            r = make(disk, out, arch, [t])
            if not check("boot %s: made" % t, r.returncode == 0, r.stdout[-400:]):
                continue
            rel, fmt, ctl = BOOT[t]
            if t == "parallels" and arch == "arm64":
                # Parallels' arm64 disk is on SATA (KB 128914: no NVMe on Apple
                # silicon), and AAVMF has no AHCI driver: QEMU cannot stand in
                # for Parallels' firmware here. local's checklist boots it.
                print("skip boot parallels (arm64): SATA, which AAVMF cannot boot; Parallels itself only")
                results.append((t, fmt, ctl, None, 0, []))
                shutil.rmtree(out)
                continue
            if t == "ova" and arch == "arm64":
                ctl = "nvme"
            if t == "ova":
                with tarfile.open(os.path.join(out, "Phoenix-t.ova")) as tf:
                    tf.extract("phoenix-disk1.vmdk", out)
                path = os.path.join(out, "phoenix-disk1.vmdk")
            elif t == "parallels":
                hdd = os.path.join(out, "Phoenix-t-parallels", "phoenix.hdd")
                path = os.path.join(hdd, ET.parse(os.path.join(hdd, "DiskDescriptor.xml")).findtext("StorageData/Storage/Image/File"))
            else:
                path = os.path.join(out, rel)
            # The disk first (bootindex), as each hypervisor's config has
            # it, not the network card's PXE. A throwaway overlay: the boot writes, the package stays as made.
            ov = os.path.join(out, "boot.qcow2")
            run([QEMU_IMG, "create", "-q", "-f", "qcow2", "-F", fmt, "-b", path, ov])
            vars_ = os.path.join(out, "vars.fd")
            with open(vars_, "wb") as f:
                f.truncate(os.path.getsize(fw))
            serial = os.path.join(out, "serial.log")
            # Hardware acceleration where the host runs the guest's
            # architecture natively: Hypervisor.framework on an Apple
            # Silicon Mac for arm64 (local, 30 Nov 2026: TCG held two cores
            # for about an hour), KVM on a Linux host of the same machine
            # type when /dev/kvm is usable; TCG everywhere else.
            accel = host_accel(arch)
            cpu = "max" if accel == "tcg" else "host"
            accel = {"tcg": "tcg,thread=multi"}.get(accel, accel)
            if arch == "arm64":
                cmd = [qemu, "-machine", "virt", "-cpu", cpu, "-smp", "2", "-m", "2048"]
            else:
                cmd = [qemu, "-machine", "q35", "-cpu", cpu, "-smp", "2", "-m", "2048"]
            cmd += ["-accel", accel, "-nographic", "-monitor", "none", "-serial", "file:" + serial,
                    "-drive", "if=pflash,format=raw,readonly=on,file=" + fw,
                    "-drive", "if=pflash,format=raw,file=" + vars_,
                    "-drive", "if=none,id=d0,format=qcow2,file=" + ov,
                    "-netdev", "user,id=n0", "-device", "virtio-net-pci,netdev=n0,romfile="]
            cmd += {"nvme": ["-device", "nvme,serial=phoenix0,drive=d0,bootindex=0"],
                    "ahci": ["-device", "ich9-ahci,id=sata", "-device", "ide-hd,bus=sata.0,drive=d0,bootindex=0"],
                    "virtio-scsi": ["-device", "virtio-scsi-pci,id=scsi", "-device", "scsi-hd,bus=scsi.0,drive=d0,bootindex=0"],
                    "virtio-blk": ["-device", "virtio-blk-pci,drive=d0,bootindex=0"]}[ctl]
            t0 = time.time()
            # QEMU's own output to a file: a pipe nobody reads would stall it once full.
            qlog = open(os.path.join(out, "qemu.log"), "w+")
            q = subprocess.Popen(cmd, stdin=subprocess.DEVNULL, stdout=qlog, stderr=subprocess.STDOUT)
            ok, why, exited = None, "", None
            try:
                while ok is None:
                    time.sleep(2)
                    log = open(serial, errors="replace").read() if os.path.exists(serial) else ""
                    ok, why = boot_state(log)
                    if ok is None and q.poll() is not None:
                        exited = q.returncode
                        ok, why = False, "QEMU exited (%d) before a login prompt" % exited
                    elif ok is None and time.time() - t0 >= timeout:
                        ok, why = False, "no login prompt in %ds (--timeout)" % timeout
            finally:
                q.kill()
                q.wait()
                qlog.seek(0)
                qout = qlog.read()
                qlog.close()
            secs = time.time() - t0
            log = open(serial, errors="replace").read() if os.path.exists(serial) else ""
            dev = sorted(set(re.findall(r"\b(nvme0n1|sda|vda)\b", log)))
            results.append((t, fmt, ctl, ok, round(secs), dev))
            detail = why + "; the serial console's end: " + log[-600:].replace("\n", " | ")
            if exited is not None:
                detail += "; QEMU: " + qout[-400:].replace("\n", " | ")
            check("boot %s (%s on %s): to a login prompt in %ds" % (t, fmt, ctl, secs), ok, detail)
            if keep:
                shutil.copy(serial, os.path.join(keep, "serial-%s-%s.log" % (arch, t)))
            shutil.rmtree(out)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    print("\nboot results (%s, %s):" % (arch, os.path.basename(disk)))
    for t, fmt, ctl, ok, secs, dev in results:
        print("  %-10s %-9s %-11s %-5s %4ds  %s" % (t, fmt, ctl, {True: "ok", False: "FAIL", None: "skip"}[ok], secs,
                                                   ",".join(dev)))


def test_host_accel():
    # The accelerator --boot picks: hvf on an Apple Silicon Mac for arm64, KVM on
    # a Linux host of the guest's type with /dev/kvm usable, else TCG.
    with tempfile.NamedTemporaryFile() as kvm:
        os.chmod(kvm.name, 0o600)
        cases = [
            ("arm64 on an Apple Silicon Mac", ("arm64", "Darwin", "arm64", "/nonexistent"), "hvf"),
            ("x86-64 on an Apple Silicon Mac (emulated)", ("x86-64", "Darwin", "arm64", "/nonexistent"), "tcg"),
            ("arm64 on an Intel Mac", ("arm64", "Darwin", "x86_64", "/nonexistent"), "tcg"),
            ("x86-64 on an Intel Mac (no hvf use here)", ("x86-64", "Darwin", "x86_64", "/nonexistent"), "tcg"),
            ("x86-64 on Linux x86_64 with /dev/kvm", ("x86-64", "Linux", "x86_64", kvm.name), "kvm"),
            ("x86-64 on Linux x86_64 without /dev/kvm", ("x86-64", "Linux", "x86_64", "/nonexistent"), "tcg"),
            ("arm64 on Linux aarch64 with /dev/kvm", ("arm64", "Linux", "aarch64", kvm.name), "kvm"),
            ("arm64 on Linux x86_64 (emulated)", ("arm64", "Linux", "x86_64", kvm.name), "tcg"),
        ]
        for name, (arch, system, machine, dev), want in cases:
            got = host_accel(arch, system=system, machine=machine, kvm=dev)
            check("host_accel: %s" % name, got == want, "got %r, want %r" % (got, want))


def main():
    sys.stdout.reconfigure(line_buffering=True)  # a long --boot shows each result as it comes
    ap = argparse.ArgumentParser()
    ap.add_argument("--boot", metavar="DISK")
    ap.add_argument("--arch", choices=["arm64", "x86-64"], default="arm64")
    ap.add_argument("--targets", default=",".join(ALL))
    ap.add_argument("--timeout", type=int, default=900)
    ap.add_argument("--keep-logs", metavar="DIR")
    a = ap.parse_args()
    if not shutil.which(QEMU_IMG):
        print("test-make-vm-packages: needs qemu-img (qemu-utils; brew install qemu)")
        return 1
    if a.boot:
        ts = [t for t in a.targets.split(",") if t]
        bad = [t for t in ts if t not in BOOT]
        if bad:
            print("unknown targets: " + ",".join(bad))
            return 2
        if a.keep_logs:
            os.makedirs(a.keep_logs, exist_ok=True)  # local, 30 Nov 2026: a missing DIR crashed the copy
        boot(a.boot, a.arch, ts, a.timeout, a.keep_logs)
    else:
        test_boot_state()
        test_host_accel()
        with tempfile.TemporaryDirectory() as tmp:
            test_cli(tmp)
            test_device_matrix(tmp)
            for arch in ("arm64", "x86-64"):
                test_packages(tmp, arch)
    print("\n%d checks, %d failed" % (checks, len(failures)))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
