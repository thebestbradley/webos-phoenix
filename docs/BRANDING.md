# Branding ideas

Ideation, not decisions. Written 29 September 2026 from the owner's
first ideas and the discussion that followed. Nothing here is chosen, and no
name is used publicly until it has been searched (see [Before choosing](#before-choosing)).

## 30 November 2026: the owner's current proposal (not decided)

The owner, 30 Nov: "the name for the operating system is going to be Ember OS 2.0
(Phoenix) based on webOS OSE … 3.0 will be Aurora. 1.0 is Legacy." And, the
same evening: "it is EmberOS and the version name was Aurora we could even
distinguish it more by saying Aurora Sky or something."

So **EmberOS is the operating system's name**, and each major version gets a
version name, as macOS and Android name their releases. The owner is sleeping
on it. **Nothing changes on the website or in the repositories yet.**

| Version | Version name | What it is today |
| --- | --- | --- |
| 1.0 | **Legacy** | Phoenix 1.0, the core: classic, never deprecated, fixed first ([ROADMAP.md](ROADMAP.md#two-lines-1x-and-20)); "Classic" on the website |
| EmberOS 2.0, based on webOS OSE | **Phoenix** | Phoenix 2.0 with the Ember Glass interface, in preview |
| EmberOS 3.0 | **Aurora**, perhaps **Aurora Sky** | Not started |

This is the newest idea; the PreOS table below stays as the earlier round.

**Notes for the decision (local, 30 Nov):**

1. **EmberOS fits.** It matches Ember Glass and the fire theme, and it was
   already the fallback below ("Ember OS"). It takes "webOS" out of the
   product name, as [LEGAL.md](LEGAL.md#name-and-trademarks) suggests, while
   "based on webOS OSE" stays the descriptive use LEGAL.md allows. Pick one
   spelling and keep it everywhere: the owner writes **EmberOS**.
2. **"Legacy" reads as "deprecated".** 1.0 is the opposite: the core, fixed
   first and never deprecated. **"Classic"**, which the website already uses
   for 1.0, says the same without that. Open too: is 1.0 "EmberOS 1.0" or
   stays "Phoenix 1.0"?
3. **"Aurora" as a version name is low risk; "Aurora Sky" is lower.** Plain
   "Aurora" is already used by operating systems: Aurora OS, Russia's
   government mobile OS, a Sailfish OS fork by Open Mobile Platform
   ([Wikipedia](https://en.wikipedia.org/wiki/Aurora_OS_(Russian_Open_mobile_platform))),
   and Universal Blue's Aurora desktop Linux
   ([getaurora.dev](https://getaurora.dev/),
   [GitHub](https://github.com/ublue-os/aurora)). As "EmberOS 3.0 Aurora" it is
   a release name, not a product name. A search found no operating system
   called "Aurora Sky". This repository also has an "Aurora Glass" 2.0 design
   direction (`docs/design-2.0/directions/aurora-glass`); its name would need
   to change if 3.0 is Aurora.
4. **"Ember OS" / "EmberOS" has only small uses found so far:** hobby kernels
   (the Rust crate [ember_os](https://lib.rs/crates/ember_os), an exokernel
   project on [SourceForge](https://sourceforge.net/projects/ember/)) and a
   hobby OS built with AI help. No product, but the register searches below
   still apply.
5. **Phoenix as the project name.** The domain (webosphoenix.org), the
   repositories, Phoenix Account and the services are all "Phoenix". With
   Phoenix as 2.0's version name, decide whether it also stays the project
   and community name.

## The idea: an OS name and a UI name

Palm split the two: **webOS** was the operating system, **Luna** and the
card view its interface. The owner's proposal keeps that split, so one OS can
carry the classic and the modern interface, and a smaller device can carry a
lighter one.

| Product line | OS name (idea) | UI name (idea) | What it is |
| --- | --- | --- | --- |
| Phones and tablets, classic | **PreOS** | **Phoenix UI 1.x** | The 1.x line: the original webOS look and feel ([ROADMAP.md](ROADMAP.md#two-lines-1x-and-20)) |
| Phones and tablets, modern | **PreOS** | **Phoenix UI 2.0** | The 2.0 revamp, with docking to monitors and TVs ([CONVERGENCE.md](CONVERGENCE.md)) |
| Watch or pendant (small screen, lighter and faster) | **PixiOS** | **Bennu UI 1.0** | A new, small-screen variant |
| VR / XR | *open* (the owner's placeholder was "webXROS") | *a mythical bird tied to many dimensions* | A later, immersive variant |

**Why these names.** Pre and Pixi were Palm's phones (the Pre, 2009, and the
smaller Pixi, 2009), so fans recognise them at once, and the Pixi was
Palm's small, light device, as the watch would be. Phoenix is the project's
name: webOS rising again. **Bennu** is the Egyptian heron-like bird that
inspired the phoenix myth: smaller, earlier, the same lineage, a good name
for the small device.

## Birds for the XR variant

| Bird | Story | Why it fits |
| --- | --- | --- |
| **Simurgh** (the favourite so far) | Persian. In Attar's *The Conference of the Birds*, thirty birds (*si murgh*) search for the Simurgh and find that together they are it | Many in one: a world made of many views, which is what an immersive interface is |
| **Ziz** | Jewish legend: a bird so large its feet stand on the earth while its head reaches the sky | Spanning realms; short and memorable |
| **Fenghuang** | The Chinese phoenix, a sign of harmony between heaven and earth | A sibling to Phoenix |
| **Huma** | Persian: a bird that never lands and lives its whole life in the air | A floating interface |

## Risks found so far

1. **Pre and Pixi are Palm product names.** HP sold the Palm trademarks in
   2014 to a company tied to TCL
   ([Wikipedia](https://en.wikipedia.org/wiki/Palm,_Inc.),
   [PhoneArena](https://www.phonearena.com/news/Palm-name-returning-to-smartphones-Alcatel-OneTouch-rumored-to-have-purchased-brand-from-HP_id64225)).
   Whether the "Pre" and "Pixi" registrations are still live was not
   confirmed. Even lapsed marks can draw a complaint when the new use leans
   on the old product's reputation, as these names would on purpose.
2. **"Pre-OS" is a technical term** for the pre-boot firmware environment
   (UEFI and similar), which makes "PreOS" hard to find in searches.
3. **"webXROS" is close to "webOS"**, LG's trademark
   ([LEGAL.md](LEGAL.md#name-and-trademarks)), and "WebXR" is the name of a
   W3C web standard. A name of our own is safer, for example the bird alone.

## Fallbacks that keep the theme

If the Palm names are not usable, name the OS after the fire or the nest
and keep the birds for the interfaces. Placeholders only, not searched:
**Ember OS** running Phoenix UI, **Spark** running Bennu UI.

## Before choosing

- Search the USPTO, EUIPO and WIPO registers for every candidate (OS names,
  UI names, the XR bird), in the software and device classes.
- Check domain names and the main app stores and social handles.
- Ask a trademark lawyer for a quick opinion on Pre and Pixi before any
  public use.
- Record the decision in [LEGAL.md](LEGAL.md#name-and-trademarks) and here.

Until then the project stays **webOS Phoenix** in the repository, and
"webOS" is used only to describe history and compatibility.
