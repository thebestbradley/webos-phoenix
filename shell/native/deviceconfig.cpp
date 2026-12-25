// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "deviceconfig.h"

#include <QDir>
#include <QFile>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonParseError>

DeviceConfig::DeviceConfig(QObject *parent)
    : QObject(parent)
{
    m_path = qEnvironmentVariable("PHOENIX_DEVICE_CONFIG", QStringLiteral("/etc/phoenix/device.json"));
    QFile f(m_path);
    if (!f.open(QIODevice::ReadOnly))
        return;
    QJsonParseError err;
    const QJsonDocument doc = QJsonDocument::fromJson(f.readAll(), &err);
    if (err.error != QJsonParseError::NoError || !doc.isObject()) {
        qWarning("phoenix: %s is not a JSON object (%s); using the defaults",
                 qPrintable(m_path), qPrintable(err.errorString()));
        return;
    }
    m_values = doc.object();
}

bool DeviceConfig::hardwareHomeButton() const
{
    return m_values.value(QStringLiteral("hardwareHomeButton")).toBool(false);
}

int DeviceConfig::homeButtonOrientationAngle() const
{
    return m_values.value(QStringLiteral("homeButtonOrientationAngle")).toInt(0);
}

QString DeviceConfig::formFactor() const
{
    const QString f = m_values.value(QStringLiteral("formFactor")).toString(QStringLiteral("auto"));
    if (f == QLatin1String("phone") || f == QLatin1String("tablet") || f == QLatin1String("auto"))
        return f;
    qWarning("phoenix: %s: formFactor \"%s\" is not phone, tablet or auto; using auto",
             qPrintable(m_path), qPrintable(f));
    return QStringLiteral("auto");
}

qreal DeviceConfig::density() const
{
    const double d = m_values.value(QStringLiteral("density")).toDouble(0);
    return d > 0 ? d : 0;
}

qreal DeviceConfig::displayCornerRadius() const
{
    const double r = m_values.value(QStringLiteral("displayCornerRadius")).toDouble(0);
    return r > 0 ? r : 0;
}

QVariantList DeviceConfig::displayCutouts() const
{
    QVariantList list;
    for (const QJsonValue &v : m_values.value(QStringLiteral("displayCutouts")).toArray()) {
        const QJsonObject c = v.toObject();
        const QString shape = c.value(QStringLiteral("shape")).toString(QStringLiteral("rect"));
        const double w = c.value(QStringLiteral("width")).toDouble(0), h = c.value(QStringLiteral("height")).toDouble(0);
        if ((shape != QLatin1String("circle") && shape != QLatin1String("rect")) || !(w > 0) || !(h > 0)) {
            qWarning("phoenix: %s: a displayCutouts entry needs a shape (circle or rect), a width and a height; left out",
                     qPrintable(m_path));
            continue;
        }
        list << QVariantMap { { QStringLiteral("shape"), shape },
                              { QStringLiteral("x"), c.value(QStringLiteral("x")).toDouble(0) },
                              { QStringLiteral("y"), c.value(QStringLiteral("y")).toDouble(0) },
                              { QStringLiteral("width"), w }, { QStringLiteral("height"), h } };
    }
    return list;
}

bool DeviceConfig::hasRingerSwitch() const
{
    return m_values.value(QStringLiteral("ringerSwitch")).isObject();
}

bool DeviceConfig::hasBacklight() const
{
    // As phoenix-devices finds it (services/devices hardware.cpp Backlight:
    // the one named, else any under /sys/class/backlight with a
    // max_brightness above 0).
    const QString base = qEnvironmentVariable("PHOENIX_SYSFS_ROOT") + QStringLiteral("/sys/class/backlight/");
    const QString name = m_values.value(QStringLiteral("backlight")).toString();
    const QStringList names = !name.isEmpty() ? QStringList { name }
        : QDir(base).entryList(QDir::Dirs | QDir::NoDotAndDotDot | QDir::System);
    for (const QString &n : names) {
        QFile max(base + n + QStringLiteral("/max_brightness"));
        if (max.open(QIODevice::ReadOnly) && max.readAll().trimmed().toInt() > 0)
            return true;
    }
    return false;
}

namespace {
QJsonObject keyboardObject(const QJsonObject &values)
{
    return values.value(QStringLiteral("hardwareKeyboard")).toObject();
}
QString modifierName(const QJsonObject &kb, const char *key, const QString &path)
{
    const QString v = kb.value(QLatin1String(key)).toString();
    if (v.isEmpty() || v == QLatin1String("alt") || v == QLatin1String("control") || v == QLatin1String("meta")
        || v == QLatin1String("shift"))
        return v;
    qWarning("phoenix: %s: hardwareKeyboard.%s \"%s\" is not alt, control, meta or shift; none",
             qPrintable(path), key, qPrintable(v));
    return QString();
}
}

bool DeviceConfig::builtInKeyboard() const
{
    return keyboardObject(m_values).value(QStringLiteral("builtIn")).toBool(false);
}

QStringList DeviceConfig::keyboardLayouts() const
{
    QStringList list;
    for (const QJsonValue &v : keyboardObject(m_values).value(QStringLiteral("layouts")).toArray())
        list << v.toString();
    return list;
}

QString DeviceConfig::orangeKey() const
{
    return modifierName(keyboardObject(m_values), "orangeKey", m_path);
}

QString DeviceConfig::symKey() const
{
    return modifierName(keyboardObject(m_values), "symKey", m_path);
}

QVariantMap DeviceConfig::keyboardAlternates() const
{
    return keyboardObject(m_values).value(QStringLiteral("alternates")).toObject().toVariantMap();
}

QVariantMap DeviceConfig::keySurface() const
{
    return m_values.value(QStringLiteral("keySurface")).toObject().toVariantMap();
}

// {"code": n} -> {code, scanCode}: the XKB keycode a key event carries
// (evdev + 8). 0 or no code: the key is there, its code not known (no scan
// code matches it; the simulator's Device menu still presses it).
QVariantMap DeviceConfig::keyEntry(const char *name) const
{
    const QJsonValue v = m_values.value(QLatin1String(name));
    if (!v.isObject())
        return QVariantMap();
    const int code = v.toObject().value(QStringLiteral("code")).toInt(0);
    if (code < 0 || code > 0x2ff) {
        qWarning("phoenix: %s: %s.code %d is not an evdev key code; the key is not read", qPrintable(m_path), name, code);
        return QVariantMap { { QStringLiteral("code"), 0 }, { QStringLiteral("scanCode"), 0 } };
    }
    return QVariantMap { { QStringLiteral("code"), code }, { QStringLiteral("scanCode"), code > 0 ? code + 8 : 0 } };
}

QVariantMap DeviceConfig::killSwitch() const
{
    const QJsonValue v = m_values.value(QStringLiteral("killSwitch"));
    if (!v.isObject())
        return QVariantMap();
    const QJsonObject o = v.toObject();
    return QVariantMap { { QStringLiteral("type"), o.value(QStringLiteral("type")).toString(QStringLiteral("EV_SW")) },
                         { QStringLiteral("code"), o.value(QStringLiteral("code")).toInt(-1) },
                         { QStringLiteral("onValue"), o.value(QStringLiteral("onValue")).toInt(1) } };
}

QVariantMap DeviceConfig::notificationLight() const
{
    const QJsonValue v = m_values.value(QStringLiteral("notificationLight"));
    if (!v.isObject())
        return QVariantMap();
    QVariantMap m = v.toObject().toVariantMap();
    if (!m.contains(QStringLiteral("led")))
        m.insert(QStringLiteral("led"), QString());
    if (!m.contains(QStringLiteral("multicolor")))
        m.insert(QStringLiteral("multicolor"), false);
    return m;
}
