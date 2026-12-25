// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "appframework.h"

#include <QDateTime>
#include <QDir>
#include <QFile>
#include <QFileInfo>
#include <QRegularExpression>

QString AppFramework::fromPage(const QByteArray &page, bool hasSourcesJson)
{
    const QString text = QString::fromUtf8(page);
    // Enyo 1 (0.10 in the core apps, 1.0 in the SDK), absolute or relative
    // to the framework folder.
    static const QRegularExpression enyo1(QStringLiteral(R"((?:^|[/"'])(?:0\.10|1\.0)/framework/enyo\.js)"));
    // Mojo's own script, or its folder.
    static const QRegularExpression mojo(QStringLiteral(R"(/usr/palm/frameworks/mojo/|(?:^|[/"'])mojo\.js\b|x-mojo-version)"));
    if (enyo1.match(text).hasMatch())
        return QStringLiteral("enyo1");
    if (mojo.match(text).hasMatch() || hasSourcesJson)
        return QStringLiteral("mojo");
    return QString();
}

QString AppFramework::of(const QUrl &dir, const QString &main) const
{
    if (main.startsWith(QLatin1String("http://"), Qt::CaseInsensitive)
        || main.startsWith(QLatin1String("https://"), Qt::CaseInsensitive))
        return QString();
    const QString folder = dir.isLocalFile() ? dir.toLocalFile() : dir.scheme().isEmpty() ? dir.toString() : QString();
    if (folder.isEmpty())
        return QString();
    const QString page = main.isEmpty() ? QStringLiteral("index.html") : main;
    const QDir d(folder);
    // Keyed by the page's time too: an app installed again over itself
    // (a developer's push) is read again.
    const QString key = folder + QLatin1Char('\n') + page + QLatin1Char('\n')
        + QString::number(QFileInfo(d.filePath(page)).lastModified().toMSecsSinceEpoch());
    auto hit = m_cache.constFind(key);
    if (hit != m_cache.constEnd())
        return *hit;
    QByteArray text;
    QFile f(d.filePath(page));
    if (f.open(QIODevice::ReadOnly))
        text = f.read(256 * 1024);
    const QString result = fromPage(text, QFileInfo::exists(d.filePath(QStringLiteral("sources.json"))));
    m_cache.insert(key, result);
    return result;
}
