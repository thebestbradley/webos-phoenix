// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The user touching the device: every touch, click, wheel turn or key, seen
// at the window before any item (or web view) gets it. The display's timers
// start again from it (LunaSysMgr's DisplayManager hears every input event
// for the same reason, DisplayManager::updateLastEvent).
//
// While asleep (the screen is off) the touch panel and keyboard are off
// too: their events stop here, except the keys in passKeys (Power, Home)
// and passScanCodes (a device's own keys Qt has no code for: the Clicks
// Communicator's Prompt Key and Clicks Key),
// which wake the screen.
//
// Only the device's own windows count, the Qt Quick ones; phoenix-sim's
// window around the screen (its menu bar, menus, toolbar and dialogs:
// widgets) is the desktop's.

#pragma once

#include <QElapsedTimer>
#include <QPointF>
#include <QObject>
#include <QVariantList>
#include <QtQml/qqmlregistration.h>

class UserActivity : public QObject
{
    Q_OBJECT
    QML_ELEMENT

    Q_PROPERTY(bool asleep READ asleep WRITE setAsleep NOTIFY asleepChanged)
    // Qt key codes that still go through while asleep.
    Q_PROPERTY(QVariantList passKeys READ passKeys WRITE setPassKeys NOTIFY passKeysChanged)
    // Native scan codes (the XKB keycode: evdev + 8) that still go through
    // while asleep, for keys known only by them (SystemKeys.scanCodes).
    Q_PROPERTY(QVariantList passScanCodes READ passScanCodes WRITE setPassScanCodes NOTIFY passScanCodesChanged)
    // While asleep, a press or click asks to wake (wakeRequested) instead of
    // going nowhere: phoenix-sim's window, whose Power button (F3) a Mac
    // keyboard keeps for itself. A device's touch panel is off: false.
    Q_PROPERTY(bool tapToWake READ tapToWake WRITE setTapToWake NOTIFY tapToWakeChanged)
    // A press let go within this many pixels of where it began is a tap
    // (tapped(), for the reticle: WindowServer::gestureEvent's QTapGesture).
    Q_PROPERTY(qreal tapRadius READ tapRadius WRITE setTapRadius NOTIFY tapRadiusChanged)

public:
    explicit UserActivity(QObject *parent = nullptr);
    ~UserActivity() override;

    bool asleep() const { return m_asleep; }
    void setAsleep(bool asleep);
    QVariantList passKeys() const { return m_passKeys; }
    void setPassKeys(const QVariantList &keys);
    QVariantList passScanCodes() const { return m_passScanCodes; }
    void setPassScanCodes(const QVariantList &codes);
    bool tapToWake() const { return m_tapToWake; }
    void setTapToWake(bool on);
    qreal tapRadius() const { return m_tapRadius; }
    void setTapRadius(qreal r);

signals:
    // At most every 250 ms while a finger moves; at once for a press or key.
    void activity();
    void asleepChanged();
    void passKeysChanged();
    void passScanCodesChanged();
    void wakeRequested();
    void tapToWakeChanged();
    void tapRadiusChanged();
    // A tap at this point of the window (its own coordinates), while awake.
    void tapped(QPointF pos);

protected:
    bool eventFilter(QObject *watched, QEvent *event) override;

private:
    void trackTap(QEvent *event);

private:
    bool m_asleep = false;
    QVariantList m_passKeys;
    QVariantList m_passScanCodes;
    bool m_tapToWake = false;
    qreal m_tapRadius = 25;
    QElapsedTimer m_lastMove;
    // The press a tap would begin with; a touch's suppresses the mouse
    // events synthesized from it.
    bool m_pressed = false;
    bool m_touching = false;
    QPointF m_pressPos;
    bool m_tapMoved = false;
};
