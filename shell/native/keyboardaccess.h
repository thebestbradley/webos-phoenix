// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Keyboard accessibility for a hardware keyboard (GAPS V8 (4); the owner
// asked for iOS's Full Keyboard Access set): sticky keys, slow keys,
// bounce keys and the key repeat delay and rate. webOS had none of these;
// they work on the keys as they come from the keyboard, before the shell
// or any app sees them, so every app gets them.
//
//   sticky keys  a modifier (Shift, Ctrl, Alt, Meta) pressed and released
//                on its own holds for the next key; pressed twice it
//                stays down until pressed again
//   slow keys    a key counts only once it has been held slowKeysDelay ms
//   bounce keys  a key pressed again within bounceKeysDelay ms of its
//                release is ignored
//   repeat       a held key repeats after repeatDelay ms, then every
//                repeatInterval ms (the keyboard's own repeats are
//                dropped); repeatDelay 0 turns repeating off
//
// Settings > Text Assist > Hardware Keyboard (GAPS V8 (5)), applied first:
//   layout       the keyboard's layout, from the keys of a US one (what a
//                device's compositor and most computers deliver): "auto"
//                (as they come), "qwertz" (German) or "azerty" (French);
//                letters, digits and punctuation by their place
//   keyRemap     the modifier keys and Caps Lock, as macOS's Modifier Keys:
//                {capslock, control, alt, meta} -> "capslock", "control",
//                "alt", "meta", "escape", "keyboard" (the TouchPad's
//                keyboard key) or "none"
// The TouchPad keyboard's keyboard key (KEYS::Key_Keyboard; evdev
// KEY_KEYBOARD, native scan code 382, which a device's compositor passes
// on) and any key remapped to it: keyboardKeyPressed(), and the shell shows
// or hides the virtual keyboard (SystemUiController.cpp:620-623,
// IMEController::setIMEActive).
//
// A keyboard built into the device, as the Pre's and the Clicks
// Communicator's (DeviceConfig.hardwareKeyboard; docs/CLICKS-COMMUNICATOR.md):
//   latchingModifiers  modifiers that behave as sticky keys do whatever
//                the setting: Shift and Orange, pressed once, hold for the
//                next key, twice lock (the Pre's keyboard; Clicks' guide:
//                "press the 123 key, then the key"; double-tap locks)
//   alternates   with Alt (Orange) held, latched or locked, the character a
//                key types instead, by its own character ({"w": "1"}); Alt
//                then goes, as the key typed its own Orange character
//   symKey       the Pre's Sym key (Qt::Key_Control there, PreKeymap.h:42;
//                0 none): pressed and let go with no other key between,
//                symKeyTapped() (the shell shows the symbols, where the Pre
//                opened WebKit's symbol picker)
// And for the key surface (KeySurface.qml): keysDown, the keyboard's keys
// held down now (not modifiers), heldModifiers, the modifiers held, latched
// or locked now, and suppressTyping, which drops the keyboard's keys (not
// modifiers) while a swipe across them is under way: a swipe never types.
//
// Only keys from the keyboard (spontaneous events) are changed; the
// virtual keyboard's (KeyInjector) and the ones this sends go through.
//
// A key's release and repeats are its press's (key and text), whatever the
// modifiers and the layout do while it is held: each press is recorded by
// the key itself (its scan code) as what it became (m_held), and its
// release and repeats are that, never worked out again. A window that
// loses the keyboard is sent the releases of the keys it holds.

#pragma once

#include <QBasicTimer>
#include <QEvent>
#include <QHash>
#include <QPair>
#include <QObject>
#include <QPointer>
#include <QSet>
#include <QVariantList>
#include <QVariantMap>
#include <QtQml/qqmlregistration.h>

class QKeyEvent;
class QWindow;

class KeyboardAccess : public QObject
{
    Q_OBJECT
    QML_ELEMENT

    Q_PROPERTY(bool stickyKeys READ stickyKeys WRITE setStickyKeys NOTIFY settingsChanged)
    Q_PROPERTY(bool slowKeys READ slowKeys WRITE setSlowKeys NOTIFY settingsChanged)
    Q_PROPERTY(int slowKeysDelay READ slowKeysDelay WRITE setSlowKeysDelay NOTIFY settingsChanged)
    Q_PROPERTY(bool bounceKeys READ bounceKeys WRITE setBounceKeys NOTIFY settingsChanged)
    Q_PROPERTY(int bounceKeysDelay READ bounceKeysDelay WRITE setBounceKeysDelay NOTIFY settingsChanged)
    // Off: the keyboard's own repeat. On: repeatDelay / repeatInterval.
    Q_PROPERTY(bool customRepeat READ customRepeat WRITE setCustomRepeat NOTIFY settingsChanged)
    Q_PROPERTY(int repeatDelay READ repeatDelay WRITE setRepeatDelay NOTIFY settingsChanged)
    Q_PROPERTY(int repeatInterval READ repeatInterval WRITE setRepeatInterval NOTIFY settingsChanged)
    // Sticky keys' modifiers waiting for the next key, and the ones locked
    // down (Qt::KeyboardModifiers), for an indicator.
    Q_PROPERTY(int latchedModifiers READ latchedModifiers NOTIFY modifiersChanged)
    Q_PROPERTY(int lockedModifiers READ lockedModifiers NOTIFY modifiersChanged)
    // A spontaneous (hardware) key went by: a keyboard is in use.
    Q_PROPERTY(bool hardwareKeySeen READ hardwareKeySeen NOTIFY hardwareKeySeenChanged)
    Q_PROPERTY(QString layout READ layout WRITE setLayout NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap keyRemap READ keyRemap WRITE setKeyRemap NOTIFY settingsChanged)
    Q_PROPERTY(int latchingModifiers READ latchingModifiers WRITE setLatchingModifiers NOTIFY settingsChanged)
    Q_PROPERTY(QVariantMap alternates READ alternates WRITE setAlternates NOTIFY settingsChanged)
    Q_PROPERTY(int symKey READ symKey WRITE setSymKey NOTIFY settingsChanged)
    Q_PROPERTY(int heldModifiers READ heldModifiers NOTIFY modifiersChanged)
    Q_PROPERTY(int keysDown READ keysDown NOTIFY keysDownChanged)
    Q_PROPERTY(bool suppressTyping READ suppressTyping WRITE setSuppressTyping NOTIFY suppressTypingChanged)
    // The system's own buttons beside the built-in ones (isSystemKey: Power,
    // the volume, Home, Back, Menu, media...), as Qt key codes: the shell's
    // SystemKeys list (the simulator's F-keys and Escape). They are not
    // typing: suppressTyping never drops them, and they count in neither
    // keysDown nor hardwareKeyPressed.
    Q_PROPERTY(QVariantList passKeys READ passKeys WRITE setPassKeys NOTIFY settingsChanged)

public:
    explicit KeyboardAccess(QObject *parent = nullptr);
    ~KeyboardAccess() override;

    bool stickyKeys() const { return m_sticky; }
    void setStickyKeys(bool on);
    bool slowKeys() const { return m_slow; }
    void setSlowKeys(bool on);
    int slowKeysDelay() const { return m_slowDelay; }
    void setSlowKeysDelay(int ms);
    bool bounceKeys() const { return m_bounce; }
    void setBounceKeys(bool on);
    int bounceKeysDelay() const { return m_bounceDelay; }
    void setBounceKeysDelay(int ms);
    bool customRepeat() const { return m_customRepeat; }
    void setCustomRepeat(bool on);
    int repeatDelay() const { return m_repeatDelay; }
    void setRepeatDelay(int ms);
    int repeatInterval() const { return m_repeatInterval; }
    void setRepeatInterval(int ms);
    int latchedModifiers() const { return int(m_latched); }
    int lockedModifiers() const { return int(m_locked); }
    bool hardwareKeySeen() const { return m_hardwareKeySeen; }
    QString layout() const { return m_layout; }
    void setLayout(const QString &l);
    QVariantMap keyRemap() const { return m_remap; }
    void setKeyRemap(const QVariantMap &m);

    int latchingModifiers() const { return int(m_latching); }
    void setLatchingModifiers(int mods);
    QVariantMap alternates() const { return m_alternates; }
    void setAlternates(const QVariantMap &m);
    int symKey() const { return m_symKey; }
    void setSymKey(int key);
    int heldModifiers() const { return int(m_physicalMods | m_latched | m_locked); }
    int keysDown() const { return int(m_down.size()); }
    bool suppressTyping() const { return m_suppress; }
    QVariantList passKeys() const { return m_passKeysList; }
    void setPassKeys(const QVariantList &keys);
    // A system button rather than a key of the keyboard.
    bool isSystemKey(int key) const;
    void setSuppressTyping(bool on);

    // A US keyboard's key (Qt key, its text, Shift) in `layout`: the key and
    // text it types there. False when the layout leaves it as it is.
    static bool translate(const QString &layout, int key, bool shift, int *outKey, QString *outText);

    // What a US keyboard's key typing `text` types in `layout` (translate;
    // the text itself where the layout leaves it): phoenix-sim's drawn
    // keyboard labels its keys with it.
    Q_INVOKABLE QString translatedText(const QString &layout, const QString &text) const;

    // Drops latched and locked modifiers (sticky keys off, the lock screen).
    Q_INVOKABLE void clearModifiers();

signals:
    void settingsChanged();
    void modifiersChanged();
    void hardwareKeySeenChanged();
    // A key pressed on the keyboard (not the virtual keyboard's).
    void hardwareKeyPressed(int key);
    // The keyboard key (or a key remapped to it).
    void keyboardKeyPressed();
    // A key the accessibility rules held back or dropped (for tests and a
    // future click sound).
    void keyIgnored(int key);
    // The Sym key on its own.
    void symKeyTapped();
    void keysDownChanged();
    void suppressTypingChanged();

protected:
    bool eventFilter(QObject *watched, QEvent *event) override;
    void timerEvent(QTimerEvent *event) override;

private:
    // A key held down, by keyId(): what its press became, which its
    // release and repeats are, whatever the modifiers and the layout do
    // meanwhile (it is let go of as it went down).
    struct HeldKey {
        enum Kind {
            Passed,     // went on as the keyboard sent it (key, text, mods)
            Sent,       // this sent it as key, text, mods
            Dropped,    // a swipe's, a bounce, the keyboard key...: never typed
            Pending,    // slow keys: not counted yet
            Orphaned,   // its window lost the keyboard and was sent its release
        };
        Kind kind = Dropped;
        bool replays = false;   // a typing key (not a modifier or remapped key)
        bool modifier = false;  // a modifier key (not remapped)
        QPointer<QWindow> window;
        int key = 0;
        QString text;
        Qt::KeyboardModifiers mods;
        quint32 scanCode = 0, virtualKey = 0, nativeMods = 0;
        bool captured = false;  // send() recorded the press it sent
        // Slow keys, while Pending: its own timer (each key held counts on
        // its own: another key pressed or let go meanwhile changes nothing)
        // and the press it sends once that runs out, as worked out.
        int slowTimer = 0;
        int slowKey = 0;
        QString slowText;
        Qt::KeyboardModifiers slowMods;
        bool slowShifted = false;
    };
    // The key's identity, the same from its press to its release: its scan
    // code, or (none: a test's keys) its Qt key at its US place unshifted.
    static quint32 keyId(const QKeyEvent *key);
    // A held key's release or repeat as its press was: 1 dealt with, 0 let
    // the event go on, -1 on to the rest of eventFilter.
    int replayHeld(QWindow *window, QKeyEvent *key, quint32 id);
    // Releases for the keys `window` (nullptr: any) holds, which it would
    // otherwise never get; the keyboard's own releases are then dropped.
    void orphanHeldKeys(QWindow *window);
    // Settings > Hardware Keyboard, then the accessibility rules.
    bool mapKey(QWindow *window, QKeyEvent *key);
    static Qt::KeyboardModifier modifierFor(int key);
    void send(QWindow *window, QEvent::Type type, int key, Qt::KeyboardModifiers mods, const QString &text,
              bool autoRepeat, quint32 scanCode, quint32 virtualKey, quint32 nativeMods);
    // After slow keys: sticky modifiers, then delivery and repeat.
    bool deliverPress(QWindow *window, QKeyEvent *key);
    bool deliverRelease(QWindow *window, QKeyEvent *key);
    void stopRepeat();
    // The accessibility rules (sticky, slow, bounce, repeat): true when the
    // event was dealt with (sent or dropped here).
    bool filterKey(QWindow *window, QKeyEvent *key);
    // keyRemap's target for a key ("" when not remapped).
    QString remapTarget(int key) const;
    Qt::KeyboardModifiers strippedModifiers() const;
    // The keyboard went to another window (or none): its keys' releases
    // go there, so nothing is held here any more (keysDown, Shift for the
    // key surface, a key a swipe dropped, a lone Sym).
    void letGoOfHeldKeys();
    // The character Orange looks up for a key: its own in the layout.
    QString orangeBase(const QKeyEvent *key) const;
    // Whether this modifier key latches (sticky keys, or a latching one).
    bool latches(int key) const;

    bool m_sticky = false;
    bool m_slow = false;
    int m_slowDelay = 300;
    bool m_bounce = false;
    int m_bounceDelay = 300;
    bool m_customRepeat = false;
    int m_repeatDelay = 500;
    int m_repeatInterval = 50;
    bool m_hardwareKeySeen = false;
    QString m_layout = QStringLiteral("auto");
    QVariantMap m_remap;
    Qt::KeyboardModifiers m_remapHeld;   // modifiers held by keys remapped to them
    QSet<int> m_remapDown;               // remapped keys down (their releases are ours)

    // A built-in keyboard's (above).
    Qt::KeyboardModifiers m_latching;
    QVariantMap m_alternates;
    int m_symKey = 0;
    bool m_symAlone = false;        // the Sym key down, nothing else yet
    // The key surface's.
    Qt::KeyboardModifiers m_physicalMods;
    QSet<quint32> m_down;           // by keyId
    bool m_suppress = false;
    QVariantList m_passKeysList;
    QSet<int> m_passKeys;
    QHash<quint32, HeldKey> m_held;
    HeldKey *m_capture = nullptr;   // the press being worked out (send() fills it)
    quint32 m_curId = 0;            // keyId of the key being worked out
    bool m_pressShifted = false;    // a latched Shift shifted it (eventFilter)

    int m_sending = 0;  // > 0 while this sends an event of its own

    // Sticky keys.
    Qt::KeyboardModifiers m_latched;
    Qt::KeyboardModifiers m_locked;
    int m_modifierDown = 0;         // a modifier pressed, nothing else yet
    bool m_otherSinceModifier = false;

    // Slow keys: the keys waiting to count are m_held's Pending ones.
    bool m_dropRelease = false;     // a remapped key's release, never counted

    // Bounce keys: when each key was last let go, by keyId (each its
    // own: another key let go meanwhile does not end its time).
    QHash<quint32, qint64> m_releasedAt;
    void noteRelease(quint32 id);
    // Slow keys: stops a Pending key's timer.
    void stopSlowTimer(HeldKey &h);

    // Repeat.
    QBasicTimer m_repeatTimer;
    QPointer<QWindow> m_repeatWindow;
    quint32 m_repeatKey = 0;        // the key held, by keyId
    int m_repeatSendKey = 0;        // what it types (an Orange character's key)
    Qt::KeyboardModifiers m_repeatMods;
    QString m_repeatText;
    quint32 m_repeatScan = 0, m_repeatVirtual = 0, m_repeatNativeMods = 0;
};
