// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// A touch-sensitive key surface as Linux sees it (the Clicks Communicator's:
// swiping across its keys scrolls; docs/CLICKS-COMMUNICATOR.md, 1). How it
// is wired is unknown until units ship, so this reads the two ways such a
// surface reaches evdev, and the device names it (device.json keySurface,
// DeviceConfig.keySurface):
//
//   "wheel"  a scroll axis: REL_WHEEL / REL_HWHEEL in notches, or their
//            high-resolution forms (REL_WHEEL_HI_RES / REL_HWHEEL_HI_RES,
//            120 a notch, Documentation/input/event-codes.rst), preferred
//            when the device sends both
//   "touch"  coordinates on its own event node: the multi-touch protocol's
//            first slot (ABS_MT_SLOT 0, ABS_MT_TRACKING_ID, ABS_MT_POSITION_X
//            and _Y; Documentation/input/multi-touch-protocol.rst) or a
//            single-touch device's ABS_X / ABS_Y with BTN_TOUCH
//   "auto"   touch if the device has ABS_MT_POSITION_X or ABS_X, else wheel
//
// It emits what the finger did, in millimetres (a touch surface's units by
// unitsPerMm, else the kernel's resolution, units per mm), or the wheel's
// notches (120 each); KeySurface.qml makes gestures of them. The device is
// found by its evdev name (name, exact) under /dev/input, never guessed: a
// mouse has a wheel too. grab takes it from the compositor (EVIOCGRAB), so
// the surface is not also a pointer. PHOENIX_INPUT_ROOT puts /dev and /sys
// under another root (tests).
//
// feed() takes one input_event's type, code and value as the device would
// send it, so the decoding is tested without a device.

#pragma once

#include <QObject>
#include <QPointer>
#include <QString>
#include <QVariantMap>
#include <QtQml/qqmlregistration.h>

class QSocketNotifier;

class KeySurfaceInput : public QObject
{
    Q_OBJECT
    QML_ELEMENT

    // device.json's keySurface ({name, kind, unitsPerMm, grab}).
    Q_PROPERTY(QVariantMap config READ config WRITE setConfig NOTIFY configChanged)
    // What it reads: "wheel" or "touch" ("" until one is open, or fed).
    Q_PROPERTY(QString kind READ kind WRITE setKind NOTIFY kindChanged)
    Q_PROPERTY(qreal unitsPerMm READ unitsPerMm WRITE setUnitsPerMm NOTIFY kindChanged)
    // The event node in use ("" none).
    Q_PROPERTY(QString devicePath READ devicePath NOTIFY devicePathChanged)

public:
    explicit KeySurfaceInput(QObject *parent = nullptr);
    ~KeySurfaceInput() override;

    QVariantMap config() const { return m_config; }
    void setConfig(const QVariantMap &config);
    QString kind() const { return m_kind; }
    void setKind(const QString &kind);
    qreal unitsPerMm() const { return m_unitsPerMm; }
    void setUnitsPerMm(qreal u);
    QString devicePath() const { return m_path; }

    // Looks for the device the config names and opens it. False if there
    // is none (or no name).
    Q_INVOKABLE bool open();
    Q_INVOKABLE void close();
    // One event (type, code, value: struct input_event's), at time ms.
    Q_INVOKABLE void feed(int type, int code, int value, qreal timeMs);

signals:
    void configChanged();
    void kindChanged();
    void devicePathChanged();
    // A finger on the surface (mm), moving, and lifted.
    void touchBegan(qreal x, qreal y, qreal time);
    void touchMoved(qreal x, qreal y, qreal time);
    void touchEnded(qreal time);
    // A wheel's turn: 120 a notch, positive up and to the right as the
    // kernel's (REL_WHEEL > 0: away from the user).
    void wheelTurned(qreal dx, qreal dy, qreal time);

private:
    void readEvents();
    void sync(qreal time);

    QVariantMap m_config;
    QString m_kind;
    qreal m_unitsPerMm = 0;
    QString m_path;
    int m_fd = -1;
    QSocketNotifier *m_notifier = nullptr;

    // Touch: the first slot's state, and the frame's changes.
    int m_slot = 0;
    bool m_down = false;           // reported down
    bool m_touching = false;       // down in this frame
    bool m_dropping = false;       // after SYN_DROPPED, to its SYN_REPORT
    bool m_haveX = false, m_haveY = false;
    qreal m_x = 0, m_y = 0;
    bool m_moved = false;
    // Wheel: this frame's turns; whether high-resolution events come.
    qreal m_wheelX = 0, m_wheelY = 0;
    bool m_hiResX = false, m_hiResY = false;
};
