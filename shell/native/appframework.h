// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// Which of Palm's frameworks an app's start page loads, so the shell can
// tell the original webOS apps (Mojo, Enyo 1) from today's web apps
// whatever their id and however they were installed (built in, a
// developer's push, an .ipk; AppKind.js "legacy"):
//
//   - "mojo": the page loads Mojo (/usr/palm/frameworks/mojo/mojo.js, the
//     Mojo SDK's template; Mojo apps declare x-mojo-version on it), or the
//     app lists its files in Mojo's sources.json (what the Marketplace
//     calls a Mojo app, packagesservice.js NEEDS_MOJO).
//   - "enyo1": the page loads Enyo 1's enyo.js from Palm's framework folder
//     (/usr/palm/frameworks/enyo/1.0/framework/enyo.js, the Enyo 1 SDK's
//     template; the Open webOS core apps load its 0.10, e.g.
//     core-apps/com.palm.app.calculator/index.html:20). Enyo 2 apps carry
//     their own enyo (enyo/enyo.js) and are not matched.
//   - "": anything else, a page that cannot be read, or a site (an
//     http(s) start page).
//
// Mojo's sources.json is in the app's own folder; the start page is
// appinfo.json's "main" (index.html when it names none), read up to
// 256 KB. Results are cached per folder, page and the page's time.

#pragma once

#include <QHash>
#include <QObject>
#include <QString>
#include <QUrl>
#include <QtQml/qqmlregistration.h>

class AppFramework : public QObject
{
    Q_OBJECT
    QML_ELEMENT
    QML_SINGLETON

public:
    using QObject::QObject;

    // dir: the app's folder (a file: URL or a path); main: appinfo.json's
    // "main", relative to it.
    Q_INVOKABLE QString of(const QUrl &dir, const QString &main) const;

    // The same, for a start page's text and whether sources.json is there.
    static QString fromPage(const QByteArray &page, bool hasSourcesJson);

private:
    mutable QHash<QString, QString> m_cache;
};
