// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "keysurfaceinput.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QSocketNotifier>

#ifdef __linux__
#include <cerrno>
#include <fcntl.h>
#include <linux/input.h>
#include <sys/ioctl.h>
#include <unistd.h>
#endif

namespace {
// The kernel's codes (include/uapi/linux/input-event-codes.h), spelled out
// so feed() and its tests build anywhere.
constexpr int kEvSyn = 0x00, kEvKey = 0x01, kEvRel = 0x02, kEvAbs = 0x03;
constexpr int kSynReport = 0, kSynDropped = 3, kBtnTouch = 0x14a;
constexpr int kRelHWheel = 0x06, kRelWheel = 0x08, kRelWheelHiRes = 0x0b, kRelHWheelHiRes = 0x0c;
constexpr int kAbsX = 0x00, kAbsY = 0x01, kAbsMtSlot = 0x2f, kAbsMtX = 0x35, kAbsMtY = 0x36, kAbsMtTrackingId = 0x39;

#ifdef __linux__
bool testBit(const unsigned long *bits, int bit)
{
    const int w = int(sizeof(unsigned long) * 8);
    return bits[bit / w] & (1UL << (bit % w));
}
#endif
} // namespace

KeySurfaceInput::KeySurfaceInput(QObject *parent)
    : QObject(parent)
{
}

KeySurfaceInput::~KeySurfaceInput()
{
    close();
}

void KeySurfaceInput::setConfig(const QVariantMap &config)
{
    if (config == m_config)
        return;
    m_config = config;
    emit configChanged();
}

void KeySurfaceInput::setKind(const QString &kind)
{
    if (kind == m_kind)
        return;
    m_kind = kind;
    emit kindChanged();
}

void KeySurfaceInput::setUnitsPerMm(qreal u)
{
    if (u == m_unitsPerMm)
        return;
    m_unitsPerMm = u;
    emit kindChanged();
}

bool KeySurfaceInput::open()
{
    close();
    const QString name = m_config.value(QStringLiteral("name")).toString();
    if (name.isEmpty())
        return false;
#ifdef __linux__
    const QString root = qEnvironmentVariable("PHOENIX_INPUT_ROOT");
    const QDir dir(root + QStringLiteral("/sys/class/input"));
    for (const QString &node : dir.entryList({ QStringLiteral("event*") }, QDir::Dirs | QDir::System, QDir::Name)) {
        QFile f(dir.filePath(node + QStringLiteral("/device/name")));
        if (!f.open(QIODevice::ReadOnly) || QString::fromUtf8(f.readAll()).trimmed() != name)
            continue;
        const QString path = root + QStringLiteral("/dev/input/") + node;
        const int fd = ::open(QFile::encodeName(path).constData(), O_RDONLY | O_NONBLOCK | O_CLOEXEC);
        if (fd < 0) {
            qWarning("phoenix: the key surface \"%s\" (%s) cannot be opened", qPrintable(name), qPrintable(path));
            continue;
        }
        // What it can do: touch coordinates, else a wheel.
        unsigned long abs[(ABS_MAX + 1) / (8 * sizeof(unsigned long)) + 1] = {};
        unsigned long rel[(REL_MAX + 1) / (8 * sizeof(unsigned long)) + 1] = {};
        ioctl(fd, EVIOCGBIT(EV_ABS, sizeof(abs)), abs);
        ioctl(fd, EVIOCGBIT(EV_REL, sizeof(rel)), rel);
        const bool mt = testBit(abs, ABS_MT_POSITION_X), st = testBit(abs, ABS_X);
        const bool wheel = testBit(rel, REL_WHEEL) || testBit(rel, REL_HWHEEL);
        QString kind = m_config.value(QStringLiteral("kind")).toString();
        if (kind != QLatin1String("touch") && kind != QLatin1String("wheel"))
            kind = mt || st ? QStringLiteral("touch") : wheel ? QStringLiteral("wheel") : QString();
        if (kind.isEmpty() || (kind == QLatin1String("touch") && !mt && !st) || (kind == QLatin1String("wheel") && !wheel)) {
            qWarning("phoenix: the key surface \"%s\" (%s) has no %s", qPrintable(name), qPrintable(path),
                     kind.isEmpty() ? "touch coordinates or wheel" : qPrintable(kind));
            ::close(fd);
            continue;
        }
        qreal upm = m_config.value(QStringLiteral("unitsPerMm")).toDouble();
        if (kind == QLatin1String("touch") && upm <= 0) {
            struct input_absinfo info = {};
            if (ioctl(fd, EVIOCGABS(mt ? ABS_MT_POSITION_X : ABS_X), &info) == 0 && info.resolution > 0)
                upm = info.resolution;
        }
        if (m_config.value(QStringLiteral("grab"), true).toBool() && ioctl(fd, EVIOCGRAB, 1) != 0)
            qWarning("phoenix: the key surface (%s) cannot be grabbed; the compositor sees it too", qPrintable(path));
        m_fd = fd;
        m_path = path;
        setKind(kind);
        setUnitsPerMm(upm > 0 ? upm : 1);
        m_notifier = new QSocketNotifier(fd, QSocketNotifier::Read, this);
        connect(m_notifier, &QSocketNotifier::activated, this, &KeySurfaceInput::readEvents);
        emit devicePathChanged();
        return true;
    }
#endif
    return false;
}

void KeySurfaceInput::close()
{
    // Gone with a finger down: that touch ends (no event will).
    if (m_down) {
        m_down = false;
        m_touching = false;
        emit touchEnded(QDateTime::currentMSecsSinceEpoch());
    }
    m_slot = 0;
    m_moved = false;
    m_dropping = false;
    m_wheelX = m_wheelY = 0;
    delete m_notifier;
    m_notifier = nullptr;
#ifdef __linux__
    if (m_fd >= 0)
        ::close(m_fd);
#endif
    m_fd = -1;
    if (!m_path.isEmpty()) {
        m_path.clear();
        emit devicePathChanged();
    }
}

void KeySurfaceInput::readEvents()
{
#ifdef __linux__
    struct input_event ev[64];
    for (;;) {
        const ssize_t n = ::read(m_fd, ev, sizeof(ev));
        if (n <= 0) {
            if (n == 0 || (errno != EAGAIN && errno != EINTR)) {
                qWarning("phoenix: the key surface (%s) went away", qPrintable(m_path));
                close();
            }
            return;
        }
        for (size_t i = 0; i < size_t(n) / sizeof(ev[0]); ++i)
            feed(ev[i].type, ev[i].code, ev[i].value, ev[i].input_event_sec * 1000.0 + ev[i].input_event_usec / 1000.0);
    }
#endif
}

void KeySurfaceInput::feed(int type, int code, int value, qreal timeMs)
{
    if (type == kEvSyn) {
        if (code == kSynDropped) {
            // The kernel's buffer overran: what was lost may be the lift.
            // The touch ends here (else it stays down, and the keyboard's
            // keys dropped, until the next one), the rest of the frame is
            // ignored up to its SYN_REPORT (linux Documentation/input/
            // event-codes.rst, SYN_DROPPED), and a finger still down counts
            // again only from a new contact.
            m_dropping = true;
            m_touching = false;
            m_moved = false;
            m_wheelX = m_wheelY = 0;
            if (m_down) {
                m_down = false;
                emit touchEnded(timeMs);
            }
            return;
        }
        if (code == kSynReport) {
            if (m_dropping) {
                m_dropping = false;
                m_moved = false;
                m_touching = false;
                m_wheelX = m_wheelY = 0;
                return;
            }
            sync(timeMs);
        }
        return;
    }
    if (m_dropping)
        return;
    if (type == kEvRel) {
        if (m_kind.isEmpty())
            setKind(QStringLiteral("wheel"));
        switch (code) {
        case kRelWheel: if (!m_hiResY) m_wheelY += value * 120.0; break;
        case kRelHWheel: if (!m_hiResX) m_wheelX += value * 120.0; break;
        case kRelWheelHiRes:
            // From now on the high-resolution ones count, not the notches
            // sent beside them.
            if (!m_hiResY) { m_hiResY = true; m_wheelY = 0; }
            m_wheelY += value;
            break;
        case kRelHWheelHiRes:
            if (!m_hiResX) { m_hiResX = true; m_wheelX = 0; }
            m_wheelX += value;
            break;
        default: break;
        }
        return;
    }
    if (type == kEvAbs) {
        if (m_kind.isEmpty())
            setKind(QStringLiteral("touch"));
        switch (code) {
        case kAbsMtSlot: m_slot = value; break;
        case kAbsMtTrackingId: if (m_slot == 0) m_touching = value >= 0; break;
        case kAbsMtX: if (m_slot == 0) { m_x = value; m_haveX = true; m_moved = true; } break;
        case kAbsMtY: if (m_slot == 0) { m_y = value; m_haveY = true; m_moved = true; } break;
        case kAbsX: m_x = value; m_haveX = true; m_moved = true; break;
        case kAbsY: m_y = value; m_haveY = true; m_moved = true; break;
        default: break;
        }
        return;
    }
    if (type == kEvKey && code == kBtnTouch)
        m_touching = value != 0;
}

void KeySurfaceInput::sync(qreal time)
{
    if (m_wheelX != 0 || m_wheelY != 0) {
        emit wheelTurned(m_wheelX, m_wheelY, time);
        m_wheelX = m_wheelY = 0;
    }
    const qreal upm = m_unitsPerMm > 0 ? m_unitsPerMm : 1;
    if (m_touching && !m_down && m_haveX && m_haveY) {
        m_down = true;
        emit touchBegan(m_x / upm, m_y / upm, time);
    } else if (m_touching && m_down && m_moved) {
        emit touchMoved(m_x / upm, m_y / upm, time);
    } else if (!m_touching && m_down) {
        m_down = false;
        emit touchEnded(time);
    }
    m_moved = false;
}
