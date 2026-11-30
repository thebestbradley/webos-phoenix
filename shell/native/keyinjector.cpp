// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "keyinjector.h"
#include "keytext.h"

#include <QCoreApplication>
#include <QInputMethodEvent>
#include <QInputMethodQueryEvent>
#include <QKeyEvent>
#include <QQuickWindow>
#include <QWheelEvent>
#include <qpa/qwindowsysteminterface.h>

bool KeyInjector::sendKey(QQuickItem *item, int key, quint32 nativeScanCode)
{
    if (!item || !item->window())
        return false;
    item->forceActiveFocus(Qt::OtherFocusReason);

    QKeyEvent press(QEvent::KeyPress, key, Qt::NoModifier, nativeScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &press);
    const bool accepted = press.isAccepted();
    QKeyEvent release(QEvent::KeyRelease, key, Qt::NoModifier, nativeScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &release);
    return accepted;
}

bool KeyInjector::sendKeyWithModifier(QQuickItem *item, int key, quint32 nativeScanCode,
                                      int modifierKey, quint32 modifierScanCode)
{
    if (!item || !item->window())
        return false;
    item->forceActiveFocus(Qt::OtherFocusReason);

    Qt::KeyboardModifiers mod = Qt::NoModifier;
    switch (modifierKey) {
    case Qt::Key_Shift: mod = Qt::ShiftModifier; break;
    case Qt::Key_Control: mod = Qt::ControlModifier; break;
    case Qt::Key_Alt: mod = Qt::AltModifier; break;
    case Qt::Key_Meta: mod = Qt::MetaModifier; break;
    default: break;
    }
    QKeyEvent modPress(QEvent::KeyPress, modifierKey, mod, modifierScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &modPress);
    QKeyEvent press(QEvent::KeyPress, key, mod, nativeScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &press);
    const bool accepted = press.isAccepted();
    QKeyEvent release(QEvent::KeyRelease, key, mod, nativeScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &release);
    QKeyEvent modRelease(QEvent::KeyRelease, modifierKey, Qt::NoModifier, modifierScanCode, 0, 0);
    QCoreApplication::sendEvent(item, &modRelease);
    return accepted;
}

static QQuickItem *focusTarget(QQuickItem *client)
{
    if (!client || !client->window())
        return nullptr;
    if (!client->hasActiveFocus())
        client->forceActiveFocus(Qt::OtherFocusReason);
    return client->window()->activeFocusItem();
}

bool KeyInjector::sendImeKey(QQuickItem *client, int key, int modifiers)
{
    QQuickItem *target = focusTarget(client);
    if (!target)
        return false;
    // The character the key types (SysmgrIMEDataInterface.cpp:171-187;
    // keytext.h, shared with the device's Maliit input method).
    const auto mods = Qt::KeyboardModifiers(modifiers);
    const QString text = PhoenixKeyText::keyText(key, mods);

    QKeyEvent press(QEvent::KeyPress, key, mods, text);
    QCoreApplication::sendEvent(target, &press);
    const bool accepted = press.isAccepted();
    QKeyEvent release(QEvent::KeyRelease, key, mods, text);
    QCoreApplication::sendEvent(target, &release);
    return accepted;
}

bool KeyInjector::commitText(QQuickItem *client, const QString &text)
{
    QQuickItem *target = focusTarget(client);
    if (!target)
        return false;
    QInputMethodEvent event;
    event.setCommitString(text);
    QCoreApplication::sendEvent(target, &event);
    return event.isAccepted();
}

bool KeyInjector::setPreedit(QQuickItem *client, const QString &text)
{
    QQuickItem *target = focusTarget(client);
    if (!target)
        return false;
    QList<QInputMethodEvent::Attribute> attributes;
    attributes << QInputMethodEvent::Attribute(QInputMethodEvent::Cursor, int(text.size()), 1);
    QInputMethodEvent event(text, attributes);
    QCoreApplication::sendEvent(target, &event);
    return event.isAccepted();
}

QVariantMap KeyInjector::surroundingText(QQuickItem *client) const
{
    if (!client || !client->window())
        return {};
    QQuickItem *focus = client->window()->activeFocusItem();
    if (!focus || (focus != client && !client->isAncestorOf(focus)))
        return {};
    QInputMethodQueryEvent query(Qt::ImSurroundingText | Qt::ImCursorPosition);
    QCoreApplication::sendEvent(focus, &query);
    const QVariant text = query.value(Qt::ImSurroundingText);
    const QVariant cursor = query.value(Qt::ImCursorPosition);
    if (text.typeId() != QMetaType::QString || !cursor.canConvert<int>())
        return {};
    return { { QStringLiteral("text"), text }, { QStringLiteral("cursor"), cursor.toInt() } };
}

bool KeyInjector::sendWheel(QQuickItem *item, qreal x, qreal y, const QPoint &pixelDelta,
                            const QPoint &angleDelta, int phase, bool inverted)
{
    if (!item || !item->window())
        return false;
    QQuickWindow *window = item->window();
    const QPointF pos = item->mapToScene(QPointF(x, y));
    QWheelEvent event(pos, window->mapToGlobal(pos), pixelDelta, angleDelta, Qt::NoButton, Qt::NoModifier,
                      Qt::ScrollPhase(phase), inverted);
    QCoreApplication::sendEvent(window, &event);
    return event.isAccepted();
}

void KeyInjector::sendHardwareKey(QQuickItem *item, bool press, int key, int modifiers, const QString &text,
                                  bool autoRepeat, int scanCode)
{
    if (!item || !item->window())
        return;
    const QEvent::Type type = press ? QEvent::KeyPress : QEvent::KeyRelease;
    if (scanCode) {
        // (No synchronous form of the extended event: delivered at once.)
        QWindowSystemInterface::handleExtendedKeyEvent(item->window(), type, key, Qt::KeyboardModifiers(modifiers),
                                                       quint32(scanCode), 0, 0, text, autoRepeat);
        QWindowSystemInterface::flushWindowSystemEvents();
        return;
    }
    QWindowSystemInterface::handleKeyEvent<QWindowSystemInterface::SynchronousDelivery>(
        item->window(), type, key, Qt::KeyboardModifiers(modifiers), text, autoRepeat);
}
