// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the device's maker says about the hardware, from a JSON file the
// device image installs: /etc/phoenix/device.json, or the file named by the
// PHOENIX_DEVICE_CONFIG environment variable. A missing file or key means
// the default. Read once, at first use.
//
//   hardwareHomeButton  (bool, default false) the device has a Home button
//       (a physical or capacitive key) that its maker uses instead of the
//       on-screen gesture bar; the shell then hides the bar and the key does
//       its job. Phoenix keeps the gesture bar on phones and tablets alike
//       otherwise.
//   homeButtonOrientationAngle  (int, default 0) where that button is, as
//       the angle from the screen's own bottom edge: 0, 90, 180 or 270
//       (luna.conf [UI] HomeButtonOrientationAngle; the TouchPad's 270).
//       The boot animation is drawn upright with the button below, and the
//       Touch to Share glow comes from its edge.
//   formFactor  (string, default "auto") "phone", "tablet" or "auto": the
//       layout (Shell.formFactor). "auto" takes the tablet layout when the
//       screen's shorter side is at least Theme.tabletMinSide legacy
//       pixels. A device names its own so it does not change layout with
//       the screen's size (the Odin 2 Portal's 7" is a tablet).
//   density  (number, default 0) device pixels per legacy pixel
//       (Shell.density: 1.0 on a Pre, 1.5 on a Pre 3); 0 derives it from
//       the panel's size as DRM reports it, which some panels get wrong.
//   displayCornerRadius  (number, default 0) the screen's rounded corners'
//       radius in device pixels; the status bar keeps its content out of
//       them (StatusBar, as Phosh's layout manager does).
//   displayCutouts  (array, default none) the camera's holes or notches in
//       the screen, each {"shape": "circle" | "rect", "x", "y", "width",
//       "height"} in device pixels on the screen upright (the compositor's
//       output, unturned). One at the top edge makes the status bar tall
//       enough to hold it and moves the clock beside it (Shell, StatusBar).
//   ringerSwitch  (object) the ringer switch (phoenix-devices reads it;
//       hasRingerSwitch here says there is one).
//   backlight  (string) the backlight's name under /sys/class/backlight
//       (phoenix-devices drives it). hasBacklight here says whether the
//       machine has it (that one, or with no name any): read from sysfs, not
//       the file, once. Without one (a VM: QEMU has none) the device's shell
//       draws the brightness itself (PhoenixViewsRoot's brightness veil).
//       PHOENIX_SYSFS_ROOT puts /sys under another root (tests).
//   hardwareKeyboard  (object) a keyboard built into the device (the
//       Clicks Communicator's; the Pre's), so the shell treats a hardware
//       keyboard as always there and the virtual keyboard stays down:
//         builtIn    (bool) it is part of the device (builtInKeyboard)
//         layouts    (array) the layouts the device is sold with
//         orangeKey  the Pre's Orange key: which modifier the keyboard
//                    sends for it ("alt", as the Pre's did,
//                    WindowServer.cpp:619-621; "" none)
//         symKey     the Pre's Sym key ("control", as the Pre's,
//                    WindowServer.cpp:623-625 and PreKeymap.h:42; "" none)
//         alternates (object) the character each key types with Orange,
//                    by the key's own character ({"w": "1"}), where the
//                    keyboard's keymap does not give them
//   keySurface  (object) a touch-sensitive key surface (KeySurfaceInput):
//       name (the evdev device's name; "" none), kind ("wheel": REL_WHEEL /
//       REL_HWHEEL, "touch": ABS_MT_*, "auto": by what it can do),
//       unitsPerMm (a touch surface's; 0: the kernel's resolution),
//       notchMm (how far a finger moves for one wheel notch), grab (take
//       it from the compositor, so it is no pointer too)
//   keyboardBacklight  (string) phoenix-devices' (an LED under
//       /sys/class/leds; "" any named *::kbd_backlight)
//   notificationLight  (object) the device has a notification light (the
//       Communicator's Signal Light; the Pre's throbber): its presence is
//       what says so (hasNotificationLight here; the simulator draws it).
//         led         the LED's name under /sys/class/leds that
//                     phoenix-devices drives ("rgb:status"); "" not known
//                     yet, so nothing is driven (it is never guessed)
//         multicolor  it is one of the kernel's multicolour LEDs
//                     (multi_intensity), so it shows the colours; false: a
//                     single colour, patterns only
//   promptKey, clicksKey  (object) the Clicks Communicator's Prompt Key
//       (hold to talk to the Assistant) and Clicks Key (the user's
//       shortcut): {"code": n}, the evdev EV_KEY code the key sends
//       (KEY_ASSISTANT, 583, and KEY_PROG1, 148, unless the port says
//       otherwise; docs/CLICKS-COMMUNICATOR.md 4). The shell knows them by
//       their scan code, code + 8 (scanCode in the map). Present: the key
//       exists (DeviceKeys.qml; Settings > Screen & Lock > Keys and switch)
//   killSwitch  (object) a two-position switch the user gives a job
//       (do-not-disturb, airplane mode, the notification light off):
//       {"type": "EV_SW" | "EV_KEY", "code": n, "onValue": 1}, read by
//       phoenix-devices and reported on com.palm.keys /switches as
//       "killswitch" ("down" on, "up" off), as the ringer switch is

#pragma once

#include <QJsonObject>
#include <QObject>
#include <QStringList>
#include <QVariantList>
#include <QVariantMap>
#include <QtQml/qqmlregistration.h>

class DeviceConfig : public QObject
{
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON
    Q_PROPERTY(bool hardwareHomeButton READ hardwareHomeButton CONSTANT)
    Q_PROPERTY(int homeButtonOrientationAngle READ homeButtonOrientationAngle CONSTANT)
    Q_PROPERTY(QString formFactor READ formFactor CONSTANT)
    Q_PROPERTY(qreal density READ density CONSTANT)
    Q_PROPERTY(qreal displayCornerRadius READ displayCornerRadius CONSTANT)
    Q_PROPERTY(QVariantList displayCutouts READ displayCutouts CONSTANT)
    Q_PROPERTY(bool hasRingerSwitch READ hasRingerSwitch CONSTANT)
    Q_PROPERTY(bool hasBacklight READ hasBacklight CONSTANT)
    Q_PROPERTY(bool builtInKeyboard READ builtInKeyboard CONSTANT)
    Q_PROPERTY(QStringList keyboardLayouts READ keyboardLayouts CONSTANT)
    Q_PROPERTY(QString orangeKey READ orangeKey CONSTANT)
    Q_PROPERTY(QString symKey READ symKey CONSTANT)
    Q_PROPERTY(QVariantMap keyboardAlternates READ keyboardAlternates CONSTANT)
    Q_PROPERTY(QVariantMap keySurface READ keySurface CONSTANT)
    Q_PROPERTY(QVariantMap notificationLight READ notificationLight CONSTANT)
    Q_PROPERTY(bool hasNotificationLight READ hasNotificationLight CONSTANT)
    Q_PROPERTY(QVariantMap promptKey READ promptKey CONSTANT)
    Q_PROPERTY(QVariantMap clicksKey READ clicksKey CONSTANT)
    Q_PROPERTY(QVariantMap killSwitch READ killSwitch CONSTANT)
    Q_PROPERTY(bool hasPromptKey READ hasPromptKey CONSTANT)
    Q_PROPERTY(bool hasClicksKey READ hasClicksKey CONSTANT)
    Q_PROPERTY(bool hasKillSwitch READ hasKillSwitch CONSTANT)
    Q_PROPERTY(QString path READ path CONSTANT)

public:
    explicit DeviceConfig(QObject *parent = nullptr);

    bool hardwareHomeButton() const;
    int homeButtonOrientationAngle() const;
    QString formFactor() const;
    qreal density() const;
    qreal displayCornerRadius() const;
    QVariantList displayCutouts() const;
    bool hasRingerSwitch() const;
    bool hasBacklight() const;
    bool builtInKeyboard() const;
    QStringList keyboardLayouts() const;
    QString orangeKey() const;
    QString symKey() const;
    QVariantMap keyboardAlternates() const;
    QVariantMap keySurface() const;
    QVariantMap notificationLight() const;
    bool hasNotificationLight() const { return !notificationLight().isEmpty(); }
    QVariantMap promptKey() const { return keyEntry("promptKey"); }
    QVariantMap clicksKey() const { return keyEntry("clicksKey"); }
    QVariantMap killSwitch() const;
    bool hasPromptKey() const { return !promptKey().isEmpty(); }
    bool hasClicksKey() const { return !clicksKey().isEmpty(); }
    bool hasKillSwitch() const { return !killSwitch().isEmpty(); }
    QString path() const { return m_path; }

private:
    QVariantMap keyEntry(const char *name) const;
    QString m_path;
    QJsonObject m_values;
};
