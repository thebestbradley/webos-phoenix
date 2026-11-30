// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "keyboardaccess.h"

#include <QCoreApplication>
#include <QDateTime>
#include <QGuiApplication>
#include <QKeyEvent>
#include <QTimerEvent>
#include <QWindow>
#include <iterator>

namespace {

bool isModifierKey(int key)
{
    switch (key) {
    case Qt::Key_Shift:
    case Qt::Key_Control:
    case Qt::Key_Alt:
    case Qt::Key_AltGr:
    case Qt::Key_Meta:
    case Qt::Key_Super_L:
    case Qt::Key_Super_R:
        return true;
    default:
        return false;
    }
}

} // namespace

KeyboardAccess::KeyboardAccess(QObject *parent)
    : QObject(parent)
{
    if (QCoreApplication::instance())
        QCoreApplication::instance()->installEventFilter(this);
    if (auto *app = qobject_cast<QGuiApplication *>(QCoreApplication::instance()))
        connect(app, &QGuiApplication::focusWindowChanged, this, &KeyboardAccess::letGoOfHeldKeys);
}

void KeyboardAccess::letGoOfHeldKeys()
{
    // (Its window had them released at its FocusOut: eventFilter.)
    orphanHeldKeys(nullptr);
    m_symAlone = false;
    const bool mods = m_physicalMods != Qt::KeyboardModifiers();
    m_physicalMods = {};
    if (mods)
        emit modifiersChanged();
    if (!m_down.isEmpty()) {
        m_down.clear();
        emit keysDownChanged();
    }
}

QString KeyboardAccess::orangeBase(const QKeyEvent *key) const
{
    // The layout was applied before (eventFilter) unless the event came
    // with Alt, Control or Meta, which it leaves alone; Orange held is Alt,
    // so it is applied here, and held and latched Orange find the same key.
    QString text = key->text();
    if (m_layout != QLatin1String("auto") && (key->modifiers() & Qt::AltModifier)
        && !(key->modifiers() & (Qt::ControlModifier | Qt::MetaModifier))) {
        int k = key->key();
        QString t = text;
        if (translate(m_layout, key->key(), key->modifiers() & Qt::ShiftModifier, &k, &t))
            text = t;
    }
    return text.toLower();
}

KeyboardAccess::~KeyboardAccess()
{
    if (QCoreApplication::instance())
        QCoreApplication::instance()->removeEventFilter(this);
}

#define KA_SETTER(name, member, type)              \
    void KeyboardAccess::name(type v)              \
    {                                              \
        if (member == v)                           \
            return;                                \
        member = v;                                \
        emit settingsChanged();                    \
    }

KA_SETTER(setSlowKeysDelay, m_slowDelay, int)
KA_SETTER(setBounceKeysDelay, m_bounceDelay, int)
KA_SETTER(setRepeatDelay, m_repeatDelay, int)
KA_SETTER(setRepeatInterval, m_repeatInterval, int)
#undef KA_SETTER

void KeyboardAccess::setStickyKeys(bool on)
{
    if (m_sticky == on)
        return;
    m_sticky = on;
    if (!on)
        clearModifiers();
    emit settingsChanged();
}

void KeyboardAccess::setSlowKeys(bool on)
{
    if (m_slow == on)
        return;
    m_slow = on;
    if (!on) {
        // The keys still waiting never count (nor do their releases).
        for (HeldKey &h : m_held)
            stopSlowTimer(h);
    }
    emit settingsChanged();
}

void KeyboardAccess::setBounceKeys(bool on)
{
    if (m_bounce == on)
        return;
    m_bounce = on;
    m_releasedAt.clear();
    emit settingsChanged();
}

void KeyboardAccess::stopSlowTimer(HeldKey &h)
{
    if (h.slowTimer)
        killTimer(h.slowTimer);
    h.slowTimer = 0;
}

void KeyboardAccess::noteRelease(quint32 id)
{
    if (!m_bounce)
        return;
    const qint64 now = QDateTime::currentMSecsSinceEpoch();
    if (m_releasedAt.size() > 64) {
        for (auto it = m_releasedAt.begin(); it != m_releasedAt.end();)
            it = now - *it >= m_bounceDelay ? m_releasedAt.erase(it) : std::next(it);
    }
    m_releasedAt.insert(id, now);
}

void KeyboardAccess::setCustomRepeat(bool on)
{
    if (m_customRepeat == on)
        return;
    m_customRepeat = on;
    if (!on)
        stopRepeat();
    emit settingsChanged();
}

void KeyboardAccess::setLatchingModifiers(int mods)
{
    const Qt::KeyboardModifiers m = Qt::KeyboardModifiers(mods) & (Qt::ShiftModifier | Qt::ControlModifier | Qt::AltModifier | Qt::MetaModifier);
    if (m == m_latching)
        return;
    m_latching = m;
    clearModifiers();
    emit settingsChanged();
}

void KeyboardAccess::setAlternates(const QVariantMap &m)
{
    if (m == m_alternates)
        return;
    m_alternates = m;
    emit settingsChanged();
}

void KeyboardAccess::setSymKey(int key)
{
    if (key == m_symKey)
        return;
    m_symKey = key;
    m_symAlone = false;
    emit settingsChanged();
}

void KeyboardAccess::setPassKeys(const QVariantList &keys)
{
    if (keys == m_passKeysList)
        return;
    m_passKeysList = keys;
    m_passKeys.clear();
    for (const QVariant &k : keys)
        m_passKeys.insert(k.toInt());
    emit settingsChanged();
}

bool KeyboardAccess::isSystemKey(int key) const
{
    switch (key) {
    // The device's buttons and switches (SystemKeys and DeviceServices
    // take them: Power, the volume, Home, the media keys) and the system
    // keys of a phone or a keyboard, none of which types.
    case Qt::Key_PowerOff: case Qt::Key_PowerDown: case Qt::Key_Sleep: case Qt::Key_WakeUp:
    case Qt::Key_Suspend: case Qt::Key_Standby: case Qt::Key_Hibernate:
    case Qt::Key_VolumeUp: case Qt::Key_VolumeDown: case Qt::Key_VolumeMute:
    case Qt::Key_MicMute: case Qt::Key_MicVolumeUp: case Qt::Key_MicVolumeDown:
    case Qt::Key_MediaPlay: case Qt::Key_MediaPause: case Qt::Key_MediaTogglePlayPause:
    case Qt::Key_MediaStop: case Qt::Key_MediaNext: case Qt::Key_MediaPrevious:
    case Qt::Key_MediaRecord: case Qt::Key_AudioForward: case Qt::Key_AudioRewind:
    case Qt::Key_Home: case Qt::Key_Back: case Qt::Key_Menu: case Qt::Key_Search:
    case Qt::Key_Print: case Qt::Key_Camera: case Qt::Key_CameraFocus:
    case Qt::Key_Call: case Qt::Key_Hangup: case Qt::Key_ToggleCallHangup:
    case Qt::Key_MonBrightnessUp: case Qt::Key_MonBrightnessDown:
    case Qt::Key_KeyboardLightOnOff: case Qt::Key_KeyboardBrightnessUp: case Qt::Key_KeyboardBrightnessDown:
        return true;
    default:
        return m_passKeys.contains(key);
    }
}

void KeyboardAccess::setSuppressTyping(bool on)
{
    if (on == m_suppress)
        return;
    m_suppress = on;
    emit suppressTypingChanged();
}

bool KeyboardAccess::latches(int key) const
{
    return isModifierKey(key) && (m_sticky || (m_latching & modifierFor(key)));
}

void KeyboardAccess::clearModifiers()
{
    if (!m_latched && !m_locked)
        return;
    m_latched = {};
    m_locked = {};
    emit modifiersChanged();
}

Qt::KeyboardModifier KeyboardAccess::modifierFor(int key)
{
    switch (key) {
    case Qt::Key_Shift: return Qt::ShiftModifier;
    case Qt::Key_Control: return Qt::ControlModifier;
    case Qt::Key_Alt:
    case Qt::Key_AltGr: return Qt::AltModifier;
    case Qt::Key_Meta:
    case Qt::Key_Super_L:
    case Qt::Key_Super_R: return Qt::MetaModifier;
    default: return Qt::NoModifier;
    }
}

void KeyboardAccess::send(QWindow *window, QEvent::Type type, int key, Qt::KeyboardModifiers mods, const QString &text,
                          bool autoRepeat, quint32 scanCode, quint32 virtualKey, quint32 nativeMods)
{
    if (!window)
        return;
    if (m_capture && type == QEvent::KeyPress && !autoRepeat && !m_capture->captured) {
        // The press a key became: what its release and repeats are.
        m_capture->captured = true;
        m_capture->key = key;
        m_capture->text = text;
        m_capture->mods = mods;
        m_capture->scanCode = scanCode;
        m_capture->virtualKey = virtualKey;
        m_capture->nativeMods = nativeMods;
    }
    QKeyEvent ev(type, key, mods, scanCode, virtualKey, nativeMods, text, autoRepeat);
    ++m_sending;
    QCoreApplication::sendEvent(window, &ev);
    --m_sending;
}

bool KeyboardAccess::deliverPress(QWindow *window, QKeyEvent *key)
{
    // key is either the keyboard's own event (false: let it go on, unless
    // sticky modifiers change it) or one slow keys held back (always sent).
    const bool heldBack = !key->spontaneous();
    const int code = key->key();
    Qt::KeyboardModifiers mods = key->modifiers();
    bool sent = false;

    // What the key types: its Orange character, if it has one now (also
    // what it repeats).
    int sendKey = code;
    QString text = key->text();
    if (latches(code)) {
        m_modifierDown = code;
        m_otherSinceModifier = false;
    } else if (!isModifierKey(code)) {
        if (m_modifierDown)
            m_otherSinceModifier = true;
        const Qt::KeyboardModifiers extra = m_latched | m_locked;
        mods |= extra;
        // Orange (Alt) with a key that has an Orange character: that.
        bool alternate = false;
        if ((mods & Qt::AltModifier) && !m_alternates.isEmpty() && text.size() == 1) {
            const QString alt = m_alternates.value(orangeBase(key)).toString();
            if (!alt.isEmpty()) {
                text = alt;
                const QChar upper = alt.at(0).toUpper();
                sendKey = alt.size() == 1 && upper.unicode() < 0x100 ? upper.unicode() : alt.at(0).unicode();
                mods &= ~Qt::AltModifier;
                alternate = true;
            }
        }
        // A latched Shift the key was not shifted for (eventFilter: with
        // Orange, Ctrl or Meta in effect) capitalises a letter, as a held
        // one would.
        if (!alternate && (extra & Qt::ShiftModifier) && !(key->modifiers() & Qt::ShiftModifier)
            && !m_pressShifted && text.size() == 1 && text.at(0).isLetter())
            text = text.toUpper();
        if (extra || alternate) {
            // (Its release and repeats: as this, eventFilter's m_held.)
            send(window, QEvent::KeyPress, sendKey, mods, text, false,
                 key->nativeScanCode(), key->nativeVirtualKey(), key->nativeModifiers());
            sent = true;
            if (m_latched) {
                m_latched = {};
                emit modifiersChanged();
            }
        }
    }
    if (!sent && heldBack) {
        send(window, QEvent::KeyPress, code, mods, key->text(), false,
             key->nativeScanCode(), key->nativeVirtualKey(), key->nativeModifiers());
        sent = true;
    }

    if (m_customRepeat && m_repeatDelay > 0 && !isModifierKey(code)) {
        m_repeatWindow = window;
        m_repeatKey = m_curId;
        m_repeatSendKey = sendKey;
        m_repeatMods = mods;
        m_repeatText = text;
        m_repeatScan = key->nativeScanCode();
        m_repeatVirtual = key->nativeVirtualKey();
        m_repeatNativeMods = key->nativeModifiers();
        // Precise: a key's repeat is timing the user feels; a coarse timer
        // may be coalesced (macOS defers a background process's timers).
        m_repeatTimer.start(m_repeatDelay, Qt::PreciseTimer, this);
    }
    return sent;
}

bool KeyboardAccess::deliverRelease(QWindow *window, QKeyEvent *key)
{
    const int code = key->key();
    if (m_curId == m_repeatKey)
        stopRepeat();

    if (latches(code)) {
        if (m_modifierDown == code && !m_otherSinceModifier) {
            // On its own: latch it; again: lock it; again: let it go.
            const Qt::KeyboardModifier mod = modifierFor(code);
            if (m_locked & mod) {
                m_locked &= ~mod;
            } else if (m_latched & mod) {
                m_latched &= ~mod;
                m_locked |= mod;
            } else {
                m_latched |= mod;
            }
            emit modifiersChanged();
        }
        m_modifierDown = 0;
        return false;
    }
    // (A key sent as something else: its release is replayHeld's.)
    Q_UNUSED(window);
    return false;
}

void KeyboardAccess::stopRepeat()
{
    m_repeatTimer.stop();
    m_repeatKey = 0;
}

void KeyboardAccess::setLayout(const QString &l)
{
    const QString v = l == QLatin1String("qwertz") || l == QLatin1String("azerty") ? l : QStringLiteral("auto");
    if (v == m_layout)
        return;
    m_layout = v;
    emit settingsChanged();
}

void KeyboardAccess::setKeyRemap(const QVariantMap &m)
{
    if (m == m_remap)
        return;
    m_remap = m;
    m_remapHeld = {};
    m_remapDown.clear();
    emit settingsChanged();
}

namespace {
// keyRemap's names for the keys it remaps, and the Qt keys of its targets.
QString remapName(int key)
{
    switch (key) {
    case Qt::Key_CapsLock: return QStringLiteral("capslock");
    case Qt::Key_Control: return QStringLiteral("control");
    case Qt::Key_Alt: return QStringLiteral("alt");
    case Qt::Key_Meta:
    case Qt::Key_Super_L:
    case Qt::Key_Super_R: return QStringLiteral("meta");
    default: return QString();
    }
}
int remapKey(const QString &target)
{
    if (target == QLatin1String("capslock")) return Qt::Key_CapsLock;
    if (target == QLatin1String("control")) return Qt::Key_Control;
    if (target == QLatin1String("alt")) return Qt::Key_Alt;
    if (target == QLatin1String("meta")) return Qt::Key_Meta;
    if (target == QLatin1String("escape")) return Qt::Key_Escape;
    return 0;
}
// evdev KEY_KEYBOARD (374) + 8: the TouchPad keyboard's keyboard key.
constexpr quint32 kKeyboardKeyScanCode = 382;

// What a US keyboard's keys type, by key: the unshifted character of the
// key a shifted one came from ("!" is the 1 key).
QChar usBase(QChar c)
{
    static const QString shifted = QStringLiteral("!@#$%^&*()_+{}|:\"~<>?");
    static const QString base = QStringLiteral("1234567890-=[]\\;'`,./");
    const int i = shifted.indexOf(c);
    return i >= 0 ? base.at(i) : c.toLower();
}
// The reverse: what a US keyboard's key types with Shift ("1" is "!").
QChar usShifted(QChar c)
{
    static const QString shifted = QStringLiteral("!@#$%^&*()_+{}|:\"~<>?");
    static const QString base = QStringLiteral("1234567890-=[]\\;'`,./");
    const int i = base.indexOf(c);
    return i >= 0 ? shifted.at(i) : c.toUpper();
}
} // namespace

QString KeyboardAccess::remapTarget(int key) const
{
    const QString name = remapName(key);
    if (name.isEmpty())
        return QString();
    const QString t = m_remap.value(name).toString();
    return t.isEmpty() || t == name ? QString() : t;
}

// The modifiers of keys remapped to something else: their own no longer count.
Qt::KeyboardModifiers KeyboardAccess::strippedModifiers() const
{
    Qt::KeyboardModifiers m;
    if (!remapTarget(Qt::Key_Control).isEmpty()) m |= Qt::ControlModifier;
    if (!remapTarget(Qt::Key_Alt).isEmpty()) m |= Qt::AltModifier;
    if (!remapTarget(Qt::Key_Meta).isEmpty()) m |= Qt::MetaModifier;
    return m;
}

QString KeyboardAccess::translatedText(const QString &layout, const QString &text) const
{
    int key = 0;
    QString t = text;
    const bool shift = text.size() == 1 && text.at(0).isUpper();
    if (!translate(layout, 0, shift, &key, &t))
        return text;
    return t;
}

bool KeyboardAccess::translate(const QString &layout, int key, bool shift, int *outKey, QString *outText)
{
    Q_UNUSED(key);
    // The key's place: its unshifted US character.
    const QChar base = outText->size() == 1 ? usBase(outText->at(0)) : QChar();
    if (base.isNull())
        return false;
    // [US base, unshifted, shifted] for the keys the layout moves.
    struct Entry { char16_t us; char16_t plain; char16_t shifted; };
    static const Entry qwertz[] = {
        { u'y', u'z', u'Z' }, { u'z', u'y', u'Y' },
        { u';', u'\u00f6', u'\u00d6' }, { u'\'', u'\u00e4', u'\u00c4' }, { u'[', u'\u00fc', u'\u00dc' },
        { u'-', u'\u00df', u'?' }, { u']', u'+', u'*' }, { u'\\', u'#', u'\'' }, { u'/', u'-', u'_' },
        { u',', u',', u';' }, { u'.', u'.', u':' }, { u'`', u'^', u'\u00b0' }, { u'=', u'\u00b4', u'`' },
        { u'1', u'1', u'!' }, { u'2', u'2', u'"' }, { u'3', u'3', u'\u00a7' }, { u'4', u'4', u'$' },
        { u'5', u'5', u'%' }, { u'6', u'6', u'&' }, { u'7', u'7', u'/' }, { u'8', u'8', u'(' },
        { u'9', u'9', u')' }, { u'0', u'0', u'=' },
    };
    static const Entry azerty[] = {
        { u'q', u'a', u'A' }, { u'a', u'q', u'Q' }, { u'w', u'z', u'Z' }, { u'z', u'w', u'W' },
        { u';', u'm', u'M' }, { u'm', u',', u'?' }, { u',', u';', u'.' }, { u'.', u':', u'/' },
        { u'/', u'!', u'\u00a7' }, { u'\'', u'\u00f9', u'%' }, { u'[', u'^', u'\u00a8' }, { u']', u'$', u'\u00a3' },
        { u'\\', u'*', u'\u00b5' }, { u'-', u')', u'\u00b0' }, { u'=', u'=', u'+' }, { u'`', u'\u00b2', u'\u00b2' },
        { u'1', u'&', u'1' }, { u'2', u'\u00e9', u'2' }, { u'3', u'"', u'3' }, { u'4', u'\'', u'4' },
        { u'5', u'(', u'5' }, { u'6', u'-', u'6' }, { u'7', u'\u00e8', u'7' }, { u'8', u'_', u'8' },
        { u'9', u'\u00e7', u'9' }, { u'0', u'\u00e0', u'0' },
    };
    const Entry *table = nullptr;
    size_t n = 0;
    if (layout == QLatin1String("qwertz")) { table = qwertz; n = std::size(qwertz); }
    else if (layout == QLatin1String("azerty")) { table = azerty; n = std::size(azerty); }
    for (size_t i = 0; table && i < n; ++i) {
        if (table[i].us != base.unicode())
            continue;
        const QChar c(shift ? table[i].shifted : table[i].plain);
        *outText = QString(c);
        // Qt's key for a character: a letter's capital (Key_A, Key_Odiaeresis).
        const QChar upper = c.toUpper();
        *outKey = c.isLetter() && upper.unicode() < 0x100 ? upper.unicode() : c.unicode();
        return true;
    }
    return false;
}

quint32 KeyboardAccess::keyId(const QKeyEvent *key)
{
    if (key->nativeScanCode())
        return 0x80000000u | key->nativeScanCode();
    // (Shift changes a US keyboard's Qt key for a symbol: Key_Exclam is
    // the 1 key's; a letter's is the same either way.)
    const int k = key->key();
    if (k > 0x20 && k < 0x7f)
        return usBase(QChar(k)).toUpper().unicode();
    return quint32(k);
}

int KeyboardAccess::replayHeld(QWindow *window, QKeyEvent *key, quint32 id)
{
    const auto it = m_held.find(id);
    if (it == m_held.end())
        return -1;
    if (key->isAutoRepeat()) {
        const HeldKey &h = *it;
        if (h.kind == HeldKey::Dropped || h.kind == HeldKey::Pending || h.kind == HeldKey::Orphaned)
            return 1;
        if (!h.replays)
            return -1;
        if (m_customRepeat)
            return 1;                   // ours replace the keyboard's
        if (h.kind == HeldKey::Passed && key->key() == h.key && key->text() == h.text)
            return 0;
        // As the press went: an Orange character, a shifted or translated
        // key repeats as itself, whatever is held now.
        send(window, key->type(), h.key, h.mods, h.text, true, h.scanCode, h.virtualKey, h.nativeMods);
        return 1;
    }
    if (key->type() != QEvent::KeyRelease)
        return -1;
    HeldKey h = m_held.take(id);
    switch (h.kind) {
    case HeldKey::Orphaned:
        return 1;                       // its window was sent its release
    case HeldKey::Dropped:
        return 1;                       // never typed: nor is its release
    case HeldKey::Pending:
        // Slow keys: let go too soon, it never happened (this key only:
        // the others held keep counting).
        stopSlowTimer(h);
        noteRelease(id);
        emit keyIgnored(key->key());
        if (!h.replays && !h.modifier) {
            // A remapped key: what it is held as is let go of (mapKey),
            // nothing sent.
            m_dropRelease = true;
            return -1;
        }
        return 1;
    default:
        break;
    }
    if (!h.replays)
        return -1;                      // a modifier's release does its own
    if (id == m_repeatKey)
        stopRepeat();
    noteRelease(id);
    if (h.kind == HeldKey::Passed && key->key() == h.key && key->text() == h.text)
        return 0;
    send(window, QEvent::KeyRelease, h.key, h.kind == HeldKey::Sent ? h.mods : key->modifiers(), h.text, false,
         h.scanCode, h.virtualKey, h.nativeMods);
    return 1;
}

void KeyboardAccess::orphanHeldKeys(QWindow *window)
{
    for (auto it = m_held.begin(); it != m_held.end(); ++it) {
        HeldKey &h = *it;
        if (h.kind == HeldKey::Orphaned || (!h.replays && !h.modifier) || (window && h.window != window))
            continue;
        if (it.key() == m_repeatKey)
            stopRepeat();
        stopSlowTimer(h);
        if (h.modifier && m_modifierDown == h.key)
            m_modifierDown = 0;
        if ((h.kind == HeldKey::Passed || h.kind == HeldKey::Sent) && h.window)
            send(h.window, QEvent::KeyRelease, h.key, h.mods, h.text, false, h.scanCode, h.virtualKey, h.nativeMods);
        h.kind = HeldKey::Orphaned;
    }
}

bool KeyboardAccess::eventFilter(QObject *watched, QEvent *event)
{
    const QEvent::Type type = event->type();
    // A key a shortcut takes (phoenix-sim's Ctrl+Alt+digit, an app's
    // QShortcut) comes only as a ShortcutOverride, never as a press: it is
    // still another key since a latching modifier went down, or Orange
    // (Alt) pressed with it latched on its release as if pressed alone.
    if (type == QEvent::ShortcutOverride && !m_sending && qobject_cast<QWindow *>(watched)) {
        const int code = static_cast<QKeyEvent *>(event)->key();
        if (m_modifierDown && !isModifierKey(code))
            m_otherSinceModifier = true;
        return false;
    }
    if (type == QEvent::FocusOut) {
        // Before the window lets go of its focused item: the keys it holds
        // are released to it, as their releases go to another window now.
        if (auto *w = qobject_cast<QWindow *>(watched))
            orphanHeldKeys(w);
        return false;
    }
    if (type != QEvent::KeyPress && type != QEvent::KeyRelease)
        return false;
    // Once per key, at the window (it then goes to the focused item).
    auto *window = qobject_cast<QWindow *>(watched);
    if (!window || m_sending || !event->spontaneous())
        return false;
    auto *key = static_cast<QKeyEvent *>(event);
    int code = key->key();

    if (!m_hardwareKeySeen) {
        m_hardwareKeySeen = true;
        emit hardwareKeySeenChanged();
    }
    // (The keyboard key is not typing: the virtual keyboard it brings up
    // stays.)
    const bool keyboardKey = key->nativeScanCode() == kKeyboardKeyScanCode
                             || remapTarget(code) == QLatin1String("keyboard");
    // A system button (Power, the volume, Home...) is not the keyboard's:
    // never dropped while a swipe lasts, nor a key held for the key surface.
    const bool systemKey = isSystemKey(code);
    if (type == QEvent::KeyPress && !key->isAutoRepeat() && !keyboardKey && !systemKey)
        emit hardwareKeyPressed(code);

    // ---- What is held (the key surface's), a swipe's keys dropped, Sym.
    const bool down = type == QEvent::KeyPress;
    // The key as Settings remaps it (keyRemap): Sym and the modifiers held
    // are what the key is now, not what it was ("none": nothing).
    const QString remapped = remapTarget(code);
    const int effective = remapped.isEmpty() ? code : remapKey(remapped);
    if (!key->isAutoRepeat()) {
        if (isModifierKey(code) || isModifierKey(effective)) {
            const Qt::KeyboardModifiers before = m_physicalMods;
            const Qt::KeyboardModifier mod = modifierFor(effective);
            if (down) m_physicalMods |= mod; else m_physicalMods &= ~mod;
            if (before != m_physicalMods)
                emit modifiersChanged();
        } else if (code != Qt::Key_CapsLock && !systemKey) {
            const int before = m_down.size();
            if (down) m_down.insert(keyId(key)); else m_down.remove(keyId(key));
            if (before != m_down.size())
                emit keysDownChanged();
        }
        if (m_symKey && effective == m_symKey) {
            // Let go with no other key since it went down: on its own.
            if (!down && m_symAlone)
                emit symKeyTapped();
            m_symAlone = down;
        } else if (down) {
            m_symAlone = false;
        }
    }

    // ---- The key held: its release and repeats are its press's. What a
    // key types depends on the modifiers and the layout in effect, which
    // can change while it is held (Orange let go first; a latched Shift
    // spent; Settings), so a release or a repeat worked out afresh could
    // be another key (QWERTZ's Orange Z, "7", let go as "z"), and the
    // keyboard's own Qt key changes with Shift (Key_Exclam, then Key_1).
    // So a press is recorded, by the key itself (keyId), as what it became,
    // and its release and repeats are that.
    const quint32 id = keyId(key);
    m_curId = id;
    m_dropRelease = false;
    const bool recorded = !keyboardKey && !systemKey && key->nativeScanCode() != kKeyboardKeyScanCode;
    if (recorded && (!down || key->isAutoRepeat())) {
        const int r = replayHeld(window, key, id);
        if (r >= 0)
            return r == 1;
    }
    if (down && m_suppress && !isModifierKey(code) && !systemKey) {
        if (recorded && !key->isAutoRepeat()) {
            HeldKey h;
            h.kind = HeldKey::Dropped;
            m_held.insert(id, h);
        }
        emit keyIgnored(code);
        return true;
    }
    if (!recorded || !down || key->isAutoRepeat())
        return mapKey(window, key);

    HeldKey h;
    h.window = window;
    const bool remappedKey = !remapped.isEmpty() || m_remapDown.contains(code);
    h.modifier = !remappedKey && isModifierKey(code);
    h.replays = !remappedKey && !isModifierKey(code);
    h.key = code;
    h.text = key->text();
    h.mods = key->modifiers();
    h.scanCode = key->nativeScanCode();
    h.virtualKey = key->nativeVirtualKey();
    h.nativeMods = key->nativeModifiers();
    HeldKey *const outer = m_capture;
    m_capture = &h;
    const bool handled = mapKey(window, key);
    m_capture = outer;
    if (h.slowTimer)
        h.kind = HeldKey::Pending;
    else if (!h.replays && !h.modifier)
        h.kind = HeldKey::Passed;   // a remapped key: its release does its own
    else if (h.captured)
        h.kind = HeldKey::Sent;
    else if (!handled)
        h.kind = HeldKey::Passed;
    else
        h.kind = HeldKey::Dropped;
    const auto old = m_held.find(id);
    if (old != m_held.end())
        stopSlowTimer(*old);        // (a press whose release never came)
    m_held.insert(id, h);
    return handled;
}

bool KeyboardAccess::mapKey(QWindow *window, QKeyEvent *key)
{
    const QEvent::Type type = key->type();
    int code = key->key();
    m_pressShifted = false;
    // ---- Settings > Hardware Keyboard: the keyboard key, remapped keys, layout.
    const bool press = type == QEvent::KeyPress;
    if (key->nativeScanCode() == kKeyboardKeyScanCode) {
        if (press && !key->isAutoRepeat())
            emit keyboardKeyPressed();
        return true;
    }
    const QString target = remapTarget(code);
    if (!target.isEmpty() || m_remapDown.contains(code)) {
        // A modifier or Caps Lock remapped: what it is now is sent instead.
        if (press && !key->isAutoRepeat())
            m_remapDown.insert(code);
        else if (!press && !key->isAutoRepeat())
            m_remapDown.remove(code);
        const QString to = target.isEmpty() ? QString() : target;
        const int toKey = remapKey(to);
        const Qt::KeyboardModifier toMod = modifierFor(toKey);
        if (toMod != Qt::NoModifier && !key->isAutoRepeat()) {
            if (press) m_remapHeld |= toMod; else m_remapHeld &= ~toMod;
        }
        if (to == QLatin1String("keyboard") && press && !key->isAutoRepeat())
            emit keyboardKeyPressed();
        if (toKey) {
            const Qt::KeyboardModifiers mods = (key->modifiers() & ~strippedModifiers()) | m_remapHeld;
            QKeyEvent mapped(type, toKey, mods, key->nativeScanCode(), key->nativeVirtualKey(),
                             key->nativeModifiers(), toKey == Qt::Key_Escape ? QStringLiteral("\x1b") : QString(),
                             key->isAutoRepeat());
            if (!filterKey(window, &mapped))
                send(window, type, toKey, mods, mapped.text(), key->isAutoRepeat(),
                     key->nativeScanCode(), key->nativeVirtualKey(), key->nativeModifiers());
        }
        return true;                       // "none", "keyboard": nothing typed
    }
    Qt::KeyboardModifiers mods = key->modifiers();
    QString text = key->text();
    bool changed = false;
    // A latched or locked Shift, as a held one: the key's shifted
    // character in the layout, for every key (sticky Shift then 1 is "!";
    // AZERTY's comma, the US M key, is "?"): the keyboard sent the key
    // unshifted, not knowing of the latch, and the layout below would
    // translate it unshifted. Not with Orange, Ctrl or Meta in effect:
    // Orange types the key's alternate (deliverPress) and a shortcut keeps
    // its key. The release is sent as the press was.
    bool shifted = false;
    if (press && !key->isAutoRepeat() && !isModifierKey(code) && text.size() == 1
               && ((m_latched | m_locked) & Qt::ShiftModifier) && !(mods & Qt::ShiftModifier)
               && !((mods | m_latched | m_locked) & (Qt::ControlModifier | Qt::AltModifier | Qt::MetaModifier))) {
        int k = code;
        QString t = text;
        // (A key the layout has: its shifted character, even where that is
        // the US one's unshifted, as AZERTY's digits.)
        const bool inLayout = m_layout != QLatin1String("auto") && translate(m_layout, code, true, &k, &t);
        if (!inLayout) {
            const QChar c = usShifted(text.at(0));
            t = QString(c);
            k = c.isLetter() && c.toUpper().unicode() < 0x100 ? c.toUpper().unicode() : c.unicode();
        }
        if (inLayout || t != text) {
            code = k;
            text = t;
            shifted = changed = true;
            m_pressShifted = true;
        }
    }
    if (!m_remap.isEmpty()) {
        const Qt::KeyboardModifiers m = (mods & ~strippedModifiers()) | m_remapHeld;
        if (m != mods) {
            mods = m;
            changed = true;
            // A Ctrl or Meta that was not there types no text.
            if (mods & (Qt::ControlModifier | Qt::MetaModifier))
                text.clear();
        }
        // Caps Lock remapped away: the keyboard's own caps lock (xkb's)
        // still changes the letters; their case is Shift's alone.
        if (!remapTarget(Qt::Key_CapsLock).isEmpty() && text.size() == 1 && text.at(0).isLetter()) {
            const QString t = (mods & Qt::ShiftModifier) ? text.toUpper() : text.toLower();
            if (t != text) { text = t; changed = true; }
        }
    }
    if (!shifted && m_layout != QLatin1String("auto") && !(mods & (Qt::ControlModifier | Qt::MetaModifier | Qt::AltModifier))) {
        int k = code;
        QString t = text;
        if (translate(m_layout, code, mods & Qt::ShiftModifier, &k, &t) && (k != code || t != text)) {
            // A letter keeps the case Caps Lock gave it.
            if (t.size() == 1 && t.at(0).isLetter() && text.size() == 1 && text.at(0).isUpper() != t.at(0).isUpper()
                && !(mods & Qt::ShiftModifier) && text.at(0).isLetter())
                t = text.at(0).isUpper() ? t.toUpper() : t.toLower();
            code = k;
            text = t;
            changed = true;
        }
    }
    if (changed) {
        QKeyEvent mapped(type, code, mods, key->nativeScanCode(), key->nativeVirtualKey(), key->nativeModifiers(),
                         text, key->isAutoRepeat());
        if (!filterKey(window, &mapped))
            send(window, type, code, mods, text, key->isAutoRepeat(),
                 key->nativeScanCode(), key->nativeVirtualKey(), key->nativeModifiers());
        return true;
    }
    return filterKey(window, key);
}

bool KeyboardAccess::filterKey(QWindow *window, QKeyEvent *key)
{
    const QEvent::Type type = key->type();
    const int code = key->key();
    if (type == QEvent::KeyRelease && !key->isAutoRepeat() && m_dropRelease) {
        m_dropRelease = false;
        return true;
    }
    if (!m_sticky && !m_latching && m_alternates.isEmpty() && !m_slow && !m_bounce && !m_customRepeat)
        return false;

    if (key->isAutoRepeat()) {
        // Ours replace the keyboard's; a key not (yet) counted does not repeat.
        // (A held key's: replayHeld, as its press went.)
        if (m_customRepeat)
            return true;
        return false;
    }

    if (type == QEvent::KeyPress) {
        // Pressed again within bounceKeysDelay of its own release.
        const auto released = m_bounce ? m_releasedAt.constFind(m_curId) : m_releasedAt.constEnd();
        if (released != m_releasedAt.constEnd()
            && QDateTime::currentMSecsSinceEpoch() - *released < m_bounceDelay) {
            // (Its release is dropped too: replayHeld.)
            emit keyIgnored(code);
            return true;
        }
        if (m_slow && m_capture) {
            // Wait: it counts if still down after slowKeysDelay, on a timer
            // of its own (timerEvent); let go before, it never happened
            // (replayHeld). (A key not recorded, a system button, goes on.)
            m_capture->slowTimer = startTimer(m_slowDelay, Qt::PreciseTimer);
            m_capture->slowKey = code;
            m_capture->slowText = key->text();
            m_capture->slowMods = key->modifiers();
            m_capture->slowShifted = m_pressShifted;
            return true;
        }
        return deliverPress(window, key);
    }

    // KeyRelease (a slow key let go too soon: replayHeld)
    noteRelease(m_curId);
    return deliverRelease(window, key);
}

void KeyboardAccess::timerEvent(QTimerEvent *event)
{
    // Slow keys: a key held its slowKeysDelay counts now.
    for (auto it = m_held.begin(); it != m_held.end(); ++it) {
        HeldKey &h = *it;
        if (!h.slowTimer || h.slowTimer != event->timerId())
            continue;
        stopSlowTimer(h);
        if (h.kind != HeldKey::Pending)
            return;
        if (!h.window) {
            h.kind = HeldKey::Dropped;
            return;
        }
        // A stand-in for the press, not spontaneous: deliverPress sends it,
        // and what it sent is what its release and repeats are.
        QKeyEvent press(QEvent::KeyPress, h.slowKey, h.slowMods, h.scanCode, h.virtualKey, h.nativeMods,
                        h.slowText, false);
        HeldKey *const outer = m_capture;
        const quint32 outerId = m_curId;
        m_capture = &h;
        m_curId = it.key();
        m_pressShifted = h.slowShifted;
        deliverPress(h.window, &press);
        m_pressShifted = false;
        m_capture = outer;
        m_curId = outerId;
        if (h.modifier || !h.replays)
            h.kind = HeldKey::Passed;   // its release does its own
        else
            h.kind = h.captured ? HeldKey::Sent : HeldKey::Dropped;
        return;
    }
    if (event->timerId() == m_repeatTimer.timerId()) {
        if (!m_repeatWindow || !m_repeatKey) {
            stopRepeat();
            return;
        }
        m_repeatTimer.start(qMax(10, m_repeatInterval), Qt::PreciseTimer, this);
        send(m_repeatWindow, QEvent::KeyPress, m_repeatSendKey, m_repeatMods, m_repeatText, true,
             m_repeatScan, m_repeatVirtual, m_repeatNativeMods);
        return;
    }
    QObject::timerEvent(event);
}
