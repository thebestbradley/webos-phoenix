// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "rootfs.h"
#ifdef PHOENIX_HAVE_WEBENGINE
#include "simdropshare.h"
#endif

#include <QBuffer>
#include <QFileInfo>
#include <QJsonArray>
#include <QDateTime>
#include <QDir>
#include <QDirIterator>
#include <QFile>
#include <QJsonDocument>
#include <QJsonObject>
#include <QMimeDatabase>
#include <QRegularExpression>
#include <QUrl>
#include <algorithm>

#ifdef PHOENIX_HAVE_WEBENGINE
#include <QNetworkAccessManager>
#include <QNetworkReply>
#include <QNetworkRequest>
#include <QPointer>
#include <QUrlQuery>
#include <QWebEngineUrlRequestJob>
#include <QWebEngineUrlScheme>
#endif

static const char kAppsPrefix[] = "/usr/palm/applications/";
// Enyo 1.0's framework pages an app opens as its own windows
// (dashboard-window/dashboard.html for enyo.windows.openDashboard).
static const char kEnyoPrefix[] = "/usr/palm/frameworks/enyo/";
static const char kRuntimeTag[] =
    "<script src=\"/usr/share/phoenix/runtime/phoenix-runtime.js\"></script>";

Rootfs::Rootfs(const QString &repoDir)
    : m_repoDir(repoDir)
{
    QFile f(QDir(repoDir).filePath(QStringLiteral("runtime/rootfs.json")));
    if (!f.open(QIODevice::ReadOnly)) {
        m_error = QStringLiteral("cannot read %1").arg(f.fileName());
        return;
    }
    const QJsonObject cfg = QJsonDocument::fromJson(f.readAll()).object();

    for (const auto &o : cfg.value(QStringLiteral("overlays")).toArray())
        m_overlays.append(QDir(repoDir).filePath(o.toString()));

    // Files of the original apps we do not redistribute (docs/LEGAL.md).
    for (const auto &e : cfg.value(QStringLiteral("exclude")).toArray())
        m_excluded.append(e.toString());

    const QJsonObject mounts = cfg.value(QStringLiteral("mounts")).toObject();
    for (auto it = mounts.begin(); it != mounts.end(); ++it)
        m_mounts.append({ it.key(), QDir(repoDir).filePath(it.value().toString()) });
    // The product (rootfs.json "product": product.json): the version the system
    // reports and the release notes it ships, at their device paths. The notes are
    // the file product.json names, so another product (2.0) names its own there.
    const QString productFile = cfg.value(QStringLiteral("product")).toString();
    if (!productFile.isEmpty()) {
        const QString product = QDir(repoDir).filePath(productFile);
        m_mounts.append({ QStringLiteral("/usr/share/phoenix/product.json"), product });
        QFile pf(product);
        const QString notes = pf.open(QIODevice::ReadOnly)
            ? QJsonDocument::fromJson(pf.readAll()).object().value(QStringLiteral("releaseNotes")).toString() : QString();
        if (!notes.isEmpty())
            m_mounts.append({ QStringLiteral("/usr/share/phoenix/release-notes.json"), QFileInfo(product).dir().filePath(notes) });
    }
    std::sort(m_mounts.begin(), m_mounts.end(), [](const auto &a, const auto &b) {
        return a.first.size() > b.first.size();
    });

    for (const auto &dirValue : cfg.value(QStringLiteral("applicationDirs")).toArray())
        m_applicationDirs.append(QDir(repoDir).filePath(dirValue.toString()));
    for (const auto &dirValue : cfg.value(QStringLiteral("systemApps")).toArray())
        m_systemApps.append(QDir(repoDir).filePath(dirValue.toString()));

    // The connector packages Phoenix comes with: installed apps, not built-in ones.
    const QString preinstalledFile = cfg.value(QStringLiteral("preinstalled")).toString();
    if (!preinstalledFile.isEmpty()) {
        QFile pf(QDir(repoDir).filePath(preinstalledFile));
        if (pf.open(QIODevice::ReadOnly)) {
            for (const auto &v : QJsonDocument::fromJson(pf.readAll()).object().value(QStringLiteral("packages")).toArray()) {
                const QJsonObject pkg = v.toObject();
                const QString id = pkg.value(QStringLiteral("id")).toString();
                const QString from = pkg.value(QStringLiteral("from")).toString();
                if (!id.isEmpty() && !from.isEmpty())
                    m_preinstalled.insert(id, QDir::cleanPath(QDir(repoDir).filePath(from)));
            }
        }
    }

    QStringList sources = m_applicationDirs + m_systemApps;
    for (const auto &mount : std::as_const(m_mounts))
        sources.append(mount.second);
    for (const QString &source : std::as_const(sources)) {
        // A submodule not fetched is an empty folder, or one holding only
        // its own submodules' empty folders (third_party/isis).
        const QFileInfo info(source);
        if (info.isFile() || (info.isDir() && QDirIterator(source, QDir::Files | QDir::Hidden, QDirIterator::Subdirectories).hasNext()))
            continue;
        QString path = QDir(repoDir).relativeFilePath(source);
        if (path.startsWith(QLatin1String("third_party/")))
            path = path.section(QLatin1Char('/'), 0, 1);
        if (!m_missing.contains(path))
            m_missing.append(path);
    }
    std::sort(m_missing.begin(), m_missing.end());

    rescan();
    m_valid = true;
}

void Rootfs::setInstalledDir(const QString &dir)
{
    m_installedDir = dir;
    seedPreinstalled();
    rescan();
}

void Rootfs::addExtraRootfs(const QString &dir)
{
    const QString abs = QDir::cleanPath(QDir(dir).absolutePath());
    if (!m_extraRootfs.contains(abs))
        m_extraRootfs.append(abs);
    rescan();
}

QString Rootfs::preinstalledMarker(const QString &appId, const QString &suffix) const
{
    return QDir(m_installedDir).filePath(QStringLiteral("var/lib/phoenix/preinstalled/") + appId + suffix);
}

void Rootfs::forgetSeeded(const QString &appId) const
{
    if (!m_installedDir.isEmpty() && m_preinstalled.contains(appId))
        QFile::remove(preinstalledMarker(appId, QStringLiteral(".seeded")));
}

// Copies the folder's files (not a build's or the tests') into dest.
static bool copyApp(const QString &from, const QString &dest)
{
    static const QStringList skip = { QStringLiteral("node_modules"), QStringLiteral(".git"), QStringLiteral("test"), QStringLiteral("tests") };
    QDirIterator it(from, QDir::Files | QDir::Hidden, QDirIterator::Subdirectories);
    while (it.hasNext()) {
        const QString file = it.next();
        const QString rel = QDir(from).relativeFilePath(file);
        if (std::any_of(skip.begin(), skip.end(), [&](const QString &s) { return rel.split(QLatin1Char('/')).contains(s); }))
            continue;
        const QString to = QDir(dest).filePath(rel);
        QDir().mkpath(QFileInfo(to).path());
        if (!QFile::copy(file, to))
            return false;
    }
    return true;
}

void Rootfs::seedPreinstalled()
{
    if (m_installedDir.isEmpty())
        return;
    for (auto it = m_preinstalled.constBegin(); it != m_preinstalled.constEnd(); ++it) {
        const QString dest = QDir(m_installedDir).filePath(QStringLiteral("usr/palm/applications/") + it.key());
        const QString offered = preinstalledMarker(it.key(), QStringLiteral(".offered"));
        const QString seeded = preinstalledMarker(it.key(), QStringLiteral(".seeded"));
        // Removed by the user, or installed from the catalog since: as it is.
        if (QFileInfo::exists(offered) && !(QFileInfo::exists(seeded) && QFileInfo::exists(dest)))
            continue;
        QString from = it.value();
        if (!QFileInfo::exists(from + QStringLiteral("/appinfo.json")))
            from += QStringLiteral("/dist");
        const QString temp = dest + QStringLiteral(".new");
        QDir(temp).removeRecursively();
        if (!QFileInfo::exists(from + QStringLiteral("/appinfo.json")) || !copyApp(from, temp)) {
            qWarning("phoenix-sim: cannot put the pre-installed %s in %s", qPrintable(it.key()), qPrintable(dest));
            QDir(temp).removeRecursively();
            continue;
        }
        QDir(dest).removeRecursively();
        QDir().rename(temp, dest);
        QDir().mkpath(QFileInfo(offered).path());
        for (const QString &marker : { offered, seeded }) {
            QFile f(marker);
            if (f.open(QIODevice::WriteOnly))
                f.write("pre-installed\n");
        }
    }
}

static const char kDataPrefix[] = "/var/luna/";

void Rootfs::setDataDir(const QString &dir)
{
    m_dataDir = dir;
    // setInstalledDir, or rescan(), reads the launch points kept there.
}

QString Rootfs::dataPath(const QString &devicePath) const
{
    const QString path = QDir::cleanPath(devicePath);
    if (m_dataDir.isEmpty() || !path.startsWith(QLatin1String(kDataPrefix))
        || path.split(QLatin1Char('/')).contains(QStringLiteral("..")))
        return {};
    return QDir::cleanPath(m_dataDir + path);
}

QString Rootfs::launchPointsDir() const
{
    return m_dataDir.isEmpty() ? QString() : dataPath(QStringLiteral("/var/luna/launchpoints"));
}

qint64 Rootfs::dirSize(const QString &dir)
{
    qint64 total = 0;
    QDirIterator it(dir, QDir::Files | QDir::Hidden | QDir::NoSymLinks, QDirIterator::Subdirectories);
    while (it.hasNext()) {
        it.next();
        total += it.fileInfo().size();
    }
    return total;
}

int Rootfs::compareVersions(const QString &a, const QString &b)
{
    // AppDescription::scan (sam src/base/AppDescription.cpp): the first three
    // dot-separated parts as numbers (stoi reads the digits a part starts
    // with), a missing part 0.
    const auto parts = [](const QString &v) {
        const QStringList p = v.split(QLatin1Char('.'));
        QList<long long> out;
        for (int i = 0; i < 3; ++i) {
            const QString s = i < p.size() ? p.at(i).trimmed() : QString();
            int n = 0;
            while (n < s.size() && s.at(n).isDigit())
                ++n;
            out.append(n ? s.left(n).toLongLong() : 0);
        }
        return out;
    };
    const auto x = parts(a), y = parts(b);
    for (int i = 0; i < 3; ++i)
        if (x.at(i) != y.at(i))
            return x.at(i) < y.at(i) ? -1 : 1;
    return 0;
}

QString Rootfs::builtinVersion(const QString &appId) const
{
    if (m_updatedBuiltins.contains(appId))
        return m_updatedBuiltins.value(appId);
    if (!hasApp(appId) || isInstalled(appId))
        return QString();
    const QString v = m_versions.value(appId);
    return v.isEmpty() ? QStringLiteral("0") : v;
}

// A PNG's width, from its header (0 if it is not a PNG). The simulator's
// tests link Qt Core only, so no QImageReader.
int Rootfs::pngSide(const QString &file)
{
    QFile f(file);
    if (!f.open(QIODevice::ReadOnly))
        return 0;
    const QByteArray head = f.read(24);
    if (head.size() < 24 || !head.startsWith("\x89PNG") || head.mid(12, 4) != "IHDR")
        return 0;
    const auto *p = reinterpret_cast<const uchar *>(head.constData()) + 16;
    return int((quint32(p[0]) << 24) | (quint32(p[1]) << 16) | (quint32(p[2]) << 8) | quint32(p[3]));
}

// The biggest <stem>-<N>x<N>.png an overlay puts beside app `id`'s icon
// (`icon` is relative to the app's folder), or "" if none does.
QString Rootfs::overlayLargestIcon(const QString &id, const QString &icon) const
{
    const QFileInfo iconInfo(icon);
    const QRegularExpression re(QLatin1Char('^') + QRegularExpression::escape(iconInfo.completeBaseName())
        + QStringLiteral("-(\\d+)x\\1\\.") + QRegularExpression::escape(iconInfo.suffix()) + QLatin1Char('$'));
    QString best;
    int bestSide = 0;
    for (const QString &overlay : m_overlays) {
        const QDir dir(QDir::cleanPath(overlay + QString::fromLatin1(kAppsPrefix) + id + QLatin1Char('/') + iconInfo.path()));
        const auto names = dir.entryList({ iconInfo.completeBaseName() + QStringLiteral("-*.") + iconInfo.suffix() }, QDir::Files);
        for (const QString &name : names) {
            const auto m = re.match(name);
            if (m.hasMatch() && m.captured(1).toInt() > bestSide) {
                bestSide = m.captured(1).toInt();
                best = dir.filePath(name);
            }
        }
    }
    return best;
}

void Rootfs::rescan()
{
    m_appDirs.clear();
    m_extraApps.clear();
    m_apps.clear();
    m_launchPoints.clear();
    m_installed.clear();
    m_dynamic.clear();
    m_versions.clear();
    m_updatedBuiltins.clear();
    QHash<QString, QVariantMap> appEntries;   // app id -> its launcher entry
    // The installed apps' versions, by id: one newer than a built-in app of
    // its id takes that app's place (builtinVersion, rootfs.h), as SAM's
    // AppDescriptionList::add keeps the newer of two copies.
    QHash<QString, QString> installedVersions;
    if (!m_installedDir.isEmpty()) {
        QDir base(QDir(m_installedDir).filePath(QStringLiteral("usr/palm/applications")));
        const auto entries = base.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
        for (const QString &name : entries) {
            if (name.endsWith(QLatin1String(".new")) || name.endsWith(QLatin1String(".old")))
                continue;
            QFile info(base.filePath(name) + QStringLiteral("/appinfo.json"));
            if (!info.open(QIODevice::ReadOnly))
                continue;
            QByteArray json = info.readAll();
            if (json.startsWith("\xEF\xBB\xBF"))
                json.remove(0, 3);
            const QJsonObject app = QJsonDocument::fromJson(json).object();
            installedVersions.insert(app.value(QStringLiteral("id")).toString(name), app.value(QStringLiteral("version")).toString());
        }
    }
    // systemApps are always hidden from the launcher (Just Type, the system UI).
    auto addApp =[&](QString appDir, const QString &name, bool system, bool installed, bool extra = false) {
        // Built apps (e.g. React) keep their installable output in dist/.
        if (!QFileInfo::exists(appDir + QStringLiteral("/appinfo.json")))
            appDir += QStringLiteral("/dist");
        QFile info(appDir + QStringLiteral("/appinfo.json"));
        if (!info.open(QIODevice::ReadOnly))
            return;
        QByteArray json = info.readAll();
        if (json.startsWith("\xEF\xBB\xBF"))   // UTF-8 BOM
            json.remove(0, 3);
        const QJsonObject app = QJsonDocument::fromJson(json).object();
        const QString id = app.value(QStringLiteral("id")).toString(name);
        // The first app of an id wins; a built-in one an update replaces
        // still holds its id against the ones after it.
        if (m_appDirs.contains(id) || (!installed && m_updatedBuiltins.contains(id)))
            return;
        const QString version = app.value(QStringLiteral("version")).toString();
        // A built-in app an installed update replaces: the update is listed
        // in its place (installed below), and this one only remembered.
        if (!installed && installedVersions.contains(id) && compareVersions(installedVersions.value(id), version) > 0) {
            if (!m_updatedBuiltins.contains(id))
                m_updatedBuiltins.insert(id, version);
            return;
        }
        m_appDirs.insert(id, appDir);
        m_versions.insert(id, version);
        if (extra)
            m_extraApps.append(id);
        const QString root = QString::fromLatin1(kAppsPrefix) + id + QLatin1Char('/');
        const QString mainFile = app.value(QStringLiteral("main")).toString(QStringLiteral("index.html"));
        // A hosted web app (an installed PWA) starts at its site's URL.
        const bool hosted = mainFile.startsWith(QLatin1String("https://")) || mainFile.startsWith(QLatin1String("http://"));
        const QString main = hosted ? mainFile : urlFor(root + mainFile);
        // Phoenix launcher metadata (see docs/APP-RUNTIME.md): launcherTab
        // (0 Apps, 1 Downloads, 2 Settings), hidden, quickLaunch (slot
        // 1-4), launchPoints.
        const QJsonObject phoenix = app.value(QStringLiteral("phoenix")).toObject();
        const int tab = phoenix.value(QStringLiteral("launcherTab")).toInt(0);
        // The launcher page the app names (Phoenix's launcherTab: 0 Apps,
        // 1 Downloads, 2 Settings, 3 Favorites), or "" to let the
        // launcher place it (LauncherLayout.pageFor: category, keywords,
        // installed).
        static const QStringList pageNames = { QStringLiteral("apps"), QStringLiteral("downloads"),
                                               QStringLiteral("prefs"), QStringLiteral("favorites") };
        auto pageOf = [](const QJsonObject &o, const QString &fallback) {
            const int t = o.value(QStringLiteral("launcherTab")).toInt(-1);
            return o.contains(QStringLiteral("launcherTab")) && t >= 0 && t < pageNames.size() ? pageNames.at(t) : fallback;
        };
        // Developer apps (docs/APP-RUNTIME.md "Developer apps"): "phoenix":
        // {"developer": true} keeps an app (or a launch point) out of the
        // launcher, the dock, Just Type and the Assistant until Developer
        // Mode is on ("devmode"); "unlock": until Developer Mode was revealed
        // (Just Type's Konami code) or is on. "" for everyone's apps.
        auto developerOf = [](const QJsonObject &o, const QString &fallback) {
            const QJsonValue d = o.value(QStringLiteral("developer"));
            if (d.isBool())
                return d.toBool() ? QStringLiteral("devmode") : QString();
            if (d.toString() == QLatin1String("unlock"))
                return QStringLiteral("unlock");
            return fallback;
        };
        const QString developer = developerOf(phoenix, QString());
        QStringList keywords;
        for (const auto &k : app.value(QStringLiteral("keywords")).toArray())
            keywords.append(k.toString());
        // Dock (Exhibition) mode: "exhibitionMode", or the older "dockMode",
        // with an optional title (ApplicationDescription.cpp:369-398).
        QJsonValue dock = app.value(QStringLiteral("exhibitionMode"));
        if (!dock.isBool())
            dock = app.value(QStringLiteral("dockMode"));
        QJsonObject dockOptions = app.value(QStringLiteral("exhibitionModeOptions")).toObject();
        if (dockOptions.isEmpty())
            dockOptions = app.value(QStringLiteral("dockModeOptions")).toObject();
        QVariantMap entry;
        entry[QStringLiteral("id")] = id;
        entry[QStringLiteral("appId")] = id;
        entry[QStringLiteral("title")] = app.value(QStringLiteral("title")).toString(id);
        entry[QStringLiteral("type")] = app.value(QStringLiteral("type")).toString(QStringLiteral("web"));
        // Shown when the launcher asks before removing it ("Remove Application?").
        entry[QStringLiteral("version")] = app.value(QStringLiteral("version")).toString();
        entry[QStringLiteral("noWindow")] = app.value(QStringLiteral("noWindow")).toBool();
        // The orientation the app's window starts in, until the page asks
        // (luna-sysmgr ApplicationDescription.cpp:464-469).
        entry[QStringLiteral("requestedWindowOrientation")] = app.value(QStringLiteral("requestedWindowOrientation")).toString();
        entry[QStringLiteral("main")] = main;
        // appinfo.json's own "main", relative to the app's folder (a site's
        // address as it is): what AppFramework.of reads for the shell.
        entry[QStringLiteral("mainFile")] = mainFile;
        // A site's part of the web: its web app manifest's scope (the
        // marketplace's "phoenix": {"pwa": {"scope"}}), else its start
        // page's origin. Links to it from other apps open it, and its own
        // links out of it go to the browser (docs/APP-RUNTIME.md "Links").
        QString scope;
        if (hosted) {
            scope = phoenix.value(QStringLiteral("pwa")).toObject().value(QStringLiteral("scope")).toString();
            if (scope.isEmpty()) {
                const QUrl start(main);
                scope = start.scheme() + QStringLiteral("://") + start.authority() + QLatin1Char('/');
            }
        }
        entry[QStringLiteral("scope")] = scope;
        entry[QStringLiteral("params")] = QString();
        // -1 keeps an app out of the launcher.
        entry[QStringLiteral("tab")] = system || phoenix.value(QStringLiteral("hidden")).toBool() ? -1 : tab;
        entry[QStringLiteral("page")] = pageOf(phoenix, QString());
        entry[QStringLiteral("category")] = app.value(QStringLiteral("category")).toString();
        entry[QStringLiteral("keywords")] = keywords.join(QLatin1Char('\n'));
        entry[QStringLiteral("dynamic")] = false;
        entry[QStringLiteral("quickLaunch")] = phoenix.value(QStringLiteral("quickLaunch")).toInt(0);
        entry[QStringLiteral("developer")] = developer;
        // The app's files on disk, for device paths the shell resolves itself (wallpapers).
        entry[QStringLiteral("dir")] = QUrl::fromLocalFile(appDir + QLatin1Char('/')).toString();
        // The shell loads icons itself, from the file on disk.
        const QString icon = app.value(QStringLiteral("icon")).toString(QStringLiteral("icon.png"));
        entry[QStringLiteral("icon")] = QUrl::fromLocalFile(appDir + QLatin1Char('/') + icon).toString();
        // A bigger picture of the icon, for dense screens and the loading
        // card: "splashicon" (luna-sysmgr ApplicationDescription.cpp:242-246;
        // icon-256x256.png in the core apps), or OSE's "largeIcon".
        QString large = app.value(QStringLiteral("splashicon")).toString();
        if (large.isEmpty())
            large = app.value(QStringLiteral("largeIcon")).toString();
        QString largeFile = large.isEmpty() ? QString() : appDir + QLatin1Char('/') + large;
        if (!largeFile.isEmpty() && !QFileInfo::exists(largeFile))
            largeFile.clear();
        // The compat overlay may add bigger icons beside the app's icon:
        // icon-512x512.png for the Open webOS apps, whose own folders are
        // submodules we leave unchanged (tools/upscale-app-icons.py). On a
        // device they are installed beside the icon, where HiDpi::icon finds
        // them; here the icon is read from the app's own folder, so the
        // biggest one the overlay adds is the large icon when it beats the
        // splashicon (the splashicon, beside the icon, is still found).
        // (Not for an app from an extra rootfs, nor an installed one: the
        // overlay's are the original's, installed in its folder on a device.)
        const QString overlayIcon = extra || installed ? QString() : overlayLargestIcon(id, icon);
        if (!overlayIcon.isEmpty() && pngSide(overlayIcon) > (largeFile.isEmpty() ? 0 : pngSide(largeFile)))
            largeFile = overlayIcon;
        entry[QStringLiteral("largeIcon")] = largeFile.isEmpty() ? QString() : QUrl::fromLocalFile(largeFile).toString();
        // The loading card's own icon and background (CardLoading.cpp:79-116):
        // the splashicon itself, drawn at SplashIconSize; "splashBackground"
        // (or "splashbackground"), tiled over the card, when the file is there.
        const QString splashIconFile = large.isEmpty() || large != app.value(QStringLiteral("splashicon")).toString()
            ? QString() : appDir + QLatin1Char('/') + large;
        entry[QStringLiteral("splashIcon")] = !splashIconFile.isEmpty() && QFileInfo::exists(splashIconFile)
            ? QUrl::fromLocalFile(splashIconFile).toString() : QString();
        QString splashBg = app.value(QStringLiteral("splashBackground")).toString();
        if (splashBg.isEmpty())
            splashBg = app.value(QStringLiteral("splashbackground")).toString();
        const QString splashBgFile = splashBg.isEmpty() ? QString() : appDir + QLatin1Char('/') + splashBg;
        entry[QStringLiteral("splashBackground")] = !splashBgFile.isEmpty() && QFileInfo::exists(splashBgFile)
            ? QUrl::fromLocalFile(splashBgFile).toString() : QString();
        // An exhibition (dock mode) app (dock, dockOptions above): the title
        // of its row in the exhibition menu, else the app's title.
        entry[QStringLiteral("exhibition")] = dock.toBool(false);
        entry[QStringLiteral("exhibitionTitle")] = dockOptions.value(QStringLiteral("title"))
            .toString(entry.value(QStringLiteral("title")).toString());
        // Touch to Share asks it for what to send (ApplicationDescription.cpp:453-455).
        entry[QStringLiteral("tapToShareSupported")] = app.value(QStringLiteral("tapToShareSupported")).toBool(false);
        // Runs in several windows at once: the launcher's icon menu offers
        // New Window (a Phoenix key, docs/APP-RUNTIME.md).
        entry[QStringLiteral("multipleInstances")] = app.value(QStringLiteral("multipleInstances")).toBool(false);
        // Installed by the user: the launcher may delete it (uninstall).
        entry[QStringLiteral("installed")] = installed;
        // An update of a built-in app: removing it brings back this version.
        const QString replaced = installed ? m_updatedBuiltins.value(id) : QString();
        entry[QStringLiteral("builtinVersion")] = replaced;
        // The app's files (getSizeOfApps, getUserInstalledAppSizes).
        const qint64 size = dirSize(appDir);
        entry[QStringLiteral("size")] = size;
        if (installed)
            m_installed.append(id);
        m_apps.append(entry);
        appEntries.insert(id, entry);
        QVariantMap record;
        record[QStringLiteral("id")] = id;
        record[QStringLiteral("appId")] = id;
        record[QStringLiteral("launchPointId")] = id + QStringLiteral("_default");
        record[QStringLiteral("title")] = entry.value(QStringLiteral("title"));
        record[QStringLiteral("appmenu")] = entry.value(QStringLiteral("title"));
        record[QStringLiteral("icon")] = root + icon;
        record[QStringLiteral("params")] = QVariantMap();
        record[QStringLiteral("hidden")] = entry.value(QStringLiteral("tab")).toInt() < 0;
        record[QStringLiteral("universalSearch")] = app.value(QStringLiteral("universalSearch")).toVariant();
        record[QStringLiteral("developer")] = developer;
        // The Assistant's commands the app adds (docs/M6-PLAN.md F3).
        if (app.contains(QStringLiteral("assistant")))
            record[QStringLiteral("assistant")] = app.value(QStringLiteral("assistant")).toVariant();
        record[QStringLiteral("removable")] = installed;
        record[QStringLiteral("version")] = app.value(QStringLiteral("version")).toString();
        // The built-in version an installed update replaces (Phoenix's).
        if (!replaced.isEmpty())
            record[QStringLiteral("builtinVersion")] = replaced;
        // LaunchPoint::toJSON (LaunchPoint.cpp:262-310): the vendor, the
        // package, its size (user-installed apps; 0 for the built-in ones).
        record[QStringLiteral("vendor")] = app.value(QStringLiteral("vendor")).toString();
        record[QStringLiteral("vendorUrl")] = app.value(QStringLiteral("vendorurl")).toString();
        record[QStringLiteral("packageId")] = id;
        record[QStringLiteral("size")] = installed ? size : 0;
        record[QStringLiteral("appSize")] = size;
        record[QStringLiteral("system")] = system;
        record[QStringLiteral("noWindow")] = app.value(QStringLiteral("noWindow")).toBool();
        // The site's handler (the application manager's urlHandlers).
        if (!scope.isEmpty())
            record[QStringLiteral("siteScope")] = scope;
        if (dock.toBool()) {
            // For listDockModeLaunchPoints (ApplicationDescription::toJSON, :770-774).
            record[QStringLiteral("exhibitionMode")] = true;
            record[QStringLiteral("dockMode")] = true;
            record[QStringLiteral("exhibitionModeTitle")] = entry.value(QStringLiteral("exhibitionTitle"));
        }
        // The types the app opens (appinfo.json "mimeTypes": [{mime, extension,
        // stream}], luna-sysmgr's resource handlers), for the application
        // manager's listAllHandlersForMime and open {target}.
        if (app.contains(QStringLiteral("mimeTypes")))
            record[QStringLiteral("mimeTypes")] = app.value(QStringLiteral("mimeTypes")).toVariant();
        // What it takes from the share sheet ("phoenix": {"shareTargets"};
        // docs/SHARE-AND-FILES.md).
        if (phoenix.contains(QStringLiteral("shareTargets")))
            record[QStringLiteral("shareTargets")] = phoenix.value(QStringLiteral("shareTargets")).toVariant();
        m_launchPoints.append(record);

        // Launch points: more launcher icons for the same app, each
        // starting it with its own launch params (its own card).
        for (const auto &lpValue : phoenix.value(QStringLiteral("launchPoints")).toArray()) {
            const QJsonObject lp = lpValue.toObject();
            const QString lpId = lp.value(QStringLiteral("id")).toString();
            if (lpId.isEmpty())
                continue;
            const QByteArray params = QJsonDocument(lp.value(QStringLiteral("params")).toObject()).toJson(QJsonDocument::Compact);
            QVariantMap point = entry;
            point[QStringLiteral("id")] = lpId;
            point[QStringLiteral("title")] = lp.value(QStringLiteral("title")).toString(entry.value(QStringLiteral("title")).toString());
            point[QStringLiteral("params")] = QString::fromUtf8(params);
            point[QStringLiteral("main")] = main + QStringLiteral("?launchParams=") + QString::fromLatin1(QUrl::toPercentEncoding(QString::fromUtf8(params)));
            point[QStringLiteral("tab")] = lp.value(QStringLiteral("launcherTab")).toInt(tab);
            point[QStringLiteral("page")] = pageOf(lp, entry.value(QStringLiteral("page")).toString());
            point[QStringLiteral("icon")] = QUrl::fromLocalFile(appDir + QLatin1Char('/') + lp.value(QStringLiteral("icon")).toString(icon)).toString();
            // Its own icon's bigger siblings are found beside it (HiDpi::icon).
            if (lp.contains(QStringLiteral("icon")))
                point[QStringLiteral("largeIcon")] = QString();
            point[QStringLiteral("noWindow")] = false;
            // The app's own entry is its exhibition, not its launch points.
            point[QStringLiteral("exhibition")] = false;
            point[QStringLiteral("quickLaunch")] = lp.value(QStringLiteral("quickLaunch")).toInt(0);
            // A launch point says for itself, else it is as its app.
            point[QStringLiteral("developer")] = developerOf(lp, developer);
            m_apps.append(point);
            QVariantMap pointRecord;
            pointRecord[QStringLiteral("id")] = id;
            pointRecord[QStringLiteral("appId")] = id;
            pointRecord[QStringLiteral("launchPointId")] = lpId;
            pointRecord[QStringLiteral("title")] = point.value(QStringLiteral("title"));
            pointRecord[QStringLiteral("appmenu")] = point.value(QStringLiteral("title"));
            pointRecord[QStringLiteral("removable")] = false;
            pointRecord[QStringLiteral("icon")] = root + lp.value(QStringLiteral("icon")).toString(icon);
            pointRecord[QStringLiteral("params")] = lp.value(QStringLiteral("params")).toObject().toVariantMap();
            pointRecord[QStringLiteral("hidden")] = false;
            pointRecord[QStringLiteral("developer")] = point.value(QStringLiteral("developer"));
            m_launchPoints.append(pointRecord);
        }
    };
    // A pre-installed package's folder is not a built-in app: its copy in
    // the installed apps is the app (seedPreinstalled).
    QStringList preinstalledDirs;
    for (const QString &d : std::as_const(m_preinstalled))
        preinstalledDirs.append(d);
    // The extra rootfs' apps first: an app there replaces the built-in one
    // with its id (addExtraRootfs).
    for (const QString &extra : std::as_const(m_extraRootfs)) {
        QDir base(extra + QString::fromLatin1(kAppsPrefix));
        const auto entries = base.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
        for (const QString &name : entries)
            addApp(base.filePath(name), name, false, false, true);
    }
    for (const QString &dir : m_applicationDirs) {
        QDir base(dir);
        const auto entries = base.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
        for (const QString &name : entries)
            if (!preinstalledDirs.contains(QDir::cleanPath(base.filePath(name))))
                addApp(base.filePath(name), name, false, false);
    }
    for (const QString &dir : m_systemApps)
        addApp(dir, QFileInfo(dir).fileName(), true, false);
    // Installed apps come last: a built-in app keeps its id.
    if (!m_installedDir.isEmpty()) {
        QDir base(QDir(m_installedDir).filePath(QStringLiteral("usr/palm/applications")));
        const auto entries = base.entryList(QDir::Dirs | QDir::NoDotAndDotDot, QDir::Name);
        for (const QString &name : entries)
            if (!name.endsWith(QLatin1String(".new")) && !name.endsWith(QLatin1String(".old")))
                addApp(base.filePath(name), name, false, true);
    }

    // Launch points apps added (applicationManager/addLaunchPoint): one
    // file each, named by its id, holding LaunchPoint::toJSON's record
    // (ApplicationManager::addLaunchPoint, scanForLaunchPoints). Those of
    // apps that are gone are left out.
    const QString lpDir = launchPointsDir();
    if (!lpDir.isEmpty()) {
        const auto files = QDir(lpDir).entryList(QDir::Files, QDir::Name);
        for (const QString &name : files) {
            QFile f(QDir(lpDir).filePath(name));
            if (!f.open(QIODevice::ReadOnly))
                continue;
            const QJsonObject lp = QJsonDocument::fromJson(f.readAll()).object();
            const QString appId = lp.value(QStringLiteral("id")).toString();
            if (!appEntries.contains(appId) || lp.value(QStringLiteral("launchPointId")).toString() != name)
                continue;
            const QVariantMap app = appEntries.value(appId);
            const QString iconPath = lp.value(QStringLiteral("icon")).toString();
            QString iconFile = iconPath.isEmpty() ? QString() : resolve(iconPath);
            if (!iconFile.isEmpty() && !QFileInfo(iconFile).isFile())
                iconFile.clear();
            const QByteArray params = QJsonDocument(lp.value(QStringLiteral("params")).toObject()).toJson(QJsonDocument::Compact);
            QVariantMap point = app;
            point[QStringLiteral("id")] = name;
            point[QStringLiteral("title")] = lp.value(QStringLiteral("title")).toString();
            point[QStringLiteral("params")] = QString::fromUtf8(params);
            const QString main = app.value(QStringLiteral("main")).toString();
            point[QStringLiteral("main")] = main + (main.contains(QLatin1Char('?')) ? QStringLiteral("&") : QStringLiteral("?"))
                + QStringLiteral("launchParams=") + QString::fromLatin1(QUrl::toPercentEncoding(QString::fromUtf8(params)));
            // A launch point of a hidden app (Settings) still shows.
            point[QStringLiteral("tab")] = 0;
            point[QStringLiteral("page")] = QStringLiteral("favorites");
            point[QStringLiteral("dynamic")] = true;
            point[QStringLiteral("icon")] = iconFile.isEmpty() ? app.value(QStringLiteral("icon")).toString()
                                                               : QUrl::fromLocalFile(iconFile).toString();
            point[QStringLiteral("largeIcon")] = QString();
            point[QStringLiteral("noWindow")] = false;
            point[QStringLiteral("quickLaunch")] = 0;
            point[QStringLiteral("removable")] = lp.value(QStringLiteral("removable")).toBool(true);
            m_apps.append(point);
            QVariantMap record = lp.toVariantMap();
            record[QStringLiteral("appId")] = appId;
            record[QStringLiteral("hidden")] = false;
            record[QStringLiteral("dynamic")] = true;
            record[QStringLiteral("developer")] = app.value(QStringLiteral("developer"));
            m_launchPoints.append(record);
            m_dynamic.insert(name, record);
        }
    }
}

QByteArray Rootfs::launchPointsJson() const
{
    QJsonArray all;
    for (const QVariantMap &lp : m_launchPoints)
        all.append(QJsonObject::fromVariantMap(lp));
    return QJsonDocument(all).toJson(QJsonDocument::Compact);
}

QString RootfsFiles::fileUrl(const QString &devicePath) const
{
    const QString file = m_rootfs->resolve(devicePath);
    return !file.isEmpty() && QFileInfo(file).isFile() ? QUrl::fromLocalFile(file).toString() : QString();
}

QVariantList RootfsFiles::twinDirectories() const
{
    QVariantList pairs;
    for (const auto &p : m_rootfs->twinDirectories())
        pairs.append(QVariant(QStringList { p.first, p.second }));
    return pairs;
}

QList<QPair<QString, QString>> Rootfs::twinDirectories() const
{
    QList<QPair<QString, QString>> pairs;
    const auto add = [&](const QString &devicePath, const QString &dir) {
        for (const QString &overlay : m_overlays) {
            const QString twin = QDir::cleanPath(overlay + devicePath);
            if (QFileInfo(twin).isDir())
                pairs.append({ QDir::cleanPath(dir), twin });
        }
    };
    for (const auto &m : m_mounts)
        if (m.first.endsWith(QLatin1Char('/')) && QFileInfo(m.second).isDir())
            add(m.first, m.second);
    // An app's own directory, served at /usr/palm/applications/<id>/: the
    // shell draws pictures it names (dashboard and banner icons) from there.
    for (auto it = m_appDirs.constBegin(); it != m_appDirs.constEnd(); ++it)
        if (!m_extraApps.contains(it.key()) && !m_installed.contains(it.key()))   // the overlay's are the original app's
            add(QString::fromLatin1(kAppsPrefix) + it.key(), it.value());
    return pairs;
}

QString Rootfs::urlFor(const QString &devicePath)
{
    return scheme() + QStringLiteral("://rootfs") + devicePath;
}

QString Rootfs::developerOverlayDir() const
{
    return m_dataDir.isEmpty() ? QString() : QDir::cleanPath(m_dataDir + QStringLiteral("/var/lib/phoenix/overlay/sim"));
}

QString Rootfs::developerOverlayFile(const QString &devicePath) const
{
    const QString base = developerOverlayDir();
    if (base.isEmpty() || !QFileInfo::exists(base + QStringLiteral("/active")))
        return {};
    const QString f = base + QStringLiteral("/upper") + devicePath;
    const QFileInfo fi(f);
    if (QFileInfo::exists(fi.absolutePath() + QStringLiteral("/.wh.") + fi.fileName()))
        return QStringLiteral("");
    return fi.isFile() ? f : QString();
}

QString Rootfs::resolve(const QString &devicePath) const
{
    const QString path = QDir::cleanPath(devicePath);
    if (path.split(QLatin1Char('/')).contains(QStringLiteral("..")) || m_excluded.contains(path))
        return {};
    // What a bundle pushed to the simulator wins (developerOverlayFile).
    const QString pushed = developerOverlayFile(path);
    if (!pushed.isNull())
        return pushed.isEmpty() ? QString() : pushed;
    const QString appsPrefix = QString::fromLatin1(kAppsPrefix);
    // An installed app is served from its own folder alone, as on a device
    // (/media/cryptofs/apps): an update of a built-in app gets neither the
    // extra rootfs' files of its id nor the overlay's fixes for the original.
    if (path.startsWith(appsPrefix) && !m_installed.isEmpty()) {
        const QString rest = path.mid(appsPrefix.size());
        const QString id = rest.section(QLatin1Char('/'), 0, 0);
        if (m_installed.contains(id))
            return m_appDirs.value(id) + rest.mid(id.size());
    }
    // An extra rootfs' files win over everything; an app it holds is served
    // from its own folder alone (not the overlay's fixes for the original).
    for (const QString &extra : m_extraRootfs) {
        const QString f = extra + path;
        if (QFileInfo(f).isFile())
            return f;
    }
    if (path.startsWith(appsPrefix) && !m_extraApps.isEmpty()) {
        const QString rest = path.mid(appsPrefix.size());
        const QString id = rest.section(QLatin1Char('/'), 0, 0);
        if (m_extraApps.contains(id))
            return m_appDirs.value(id) + rest.mid(id.size());
    }
    for (const QString &overlay : m_overlays) {
        const QString f = overlay + path;
        if (QFileInfo(f).isFile())
            return f;
    }
    for (const auto &m : m_mounts) {
        QString prefix = m.first;
        if (path == prefix || path + QLatin1Char('/') == prefix)
            return m.second;
        if (path.startsWith(prefix))
            return m.second + path.mid(prefix.size());
    }
    const QString data = dataPath(path);
    if (!data.isEmpty())
        return data;
    if (path.startsWith(appsPrefix)) {
        const QString rest = path.mid(appsPrefix.size());
        const QString id = rest.section(QLatin1Char('/'), 0, 0);
        const auto it = m_appDirs.constFind(id);
        if (it != m_appDirs.constEnd())
            return it.value() + rest.mid(id.size());
    }
    return {};
}

#ifdef PHOENIX_HAVE_WEBENGINE
void RootfsSchemeHandler::registerScheme()
{
    QWebEngineUrlScheme scheme(Rootfs::scheme().toLatin1());
    // A host-based "standard" scheme gives every app one shared origin
    // (phoenix://rootfs), so they share localStorage like apps on a device
    // share db8, and absolute paths like /usr/palm/frameworks/... resolve.
    scheme.setSyntax(QWebEngineUrlScheme::Syntax::Host);
    // FetchApiAllowed (Qt 6.6+): fetch() works on it, as on a device's
    // file:// apps. Flutter's web apps load their renderer (WebAssembly) and
    // fonts with fetch(); without it Chromium refuses the scheme.
    QWebEngineUrlScheme::Flags flags = QWebEngineUrlScheme::SecureScheme
                                       | QWebEngineUrlScheme::LocalAccessAllowed
                                       | QWebEngineUrlScheme::CorsEnabled;
#if QT_VERSION >= QT_VERSION_CHECK(6, 6, 0)
    flags |= QWebEngineUrlScheme::FetchApiAllowed;
#endif
    scheme.setFlags(flags);
    QWebEngineUrlScheme::registerScheme(scheme);
}

static void replyJson(QWebEngineUrlRequestJob *job, const QJsonObject &o)
{
    auto *buffer = new QBuffer(job);
    buffer->setData(QJsonDocument(o).toJson(QJsonDocument::Compact));
    buffer->open(QIODevice::ReadOnly);
    job->reply("application/json;charset=utf-8", buffer);
}

void RootfsSchemeHandler::proxy(QWebEngineUrlRequestJob *job)
{
    const QJsonObject req = QJsonDocument::fromJson(
        QUrlQuery(job->requestUrl()).queryItemValue(QStringLiteral("req"), QUrl::FullyDecoded).toUtf8()).object();
    const QUrl url(req.value(QStringLiteral("url")).toString());
    if (!url.isValid() || (url.scheme() != QLatin1String("http") && url.scheme() != QLatin1String("https")) || url.host().isEmpty()) {
        replyJson(job, { { QStringLiteral("error"), QStringLiteral("unsupported URL: ") + url.toString() },
                         { QStringLiteral("code"), QStringLiteral("BAD_SERVER") } });
        return;
    }
    if (!m_network)
        m_network = new QNetworkAccessManager(this);
    QNetworkRequest nr(url);
    // A minute without a byte ends a request; three for the on-device
    // model on the loopback (llama-server answers only when done: loading
    // the model and reading the commands as tools can take over a minute on
    // a busy computer, as the device's service allows, lib/node-device.js).
    // A request may ask for less ({timeoutMs}: the on-device model's
    // deadline, apps/assistant/service/assistant.js bounded): closed then,
    // so llama-server drops it rather than keep the next question waiting.
    const bool loopback = url.host() == QLatin1String("127.0.0.1") || url.host() == QLatin1String("localhost");
    const int asked = req.value(QStringLiteral("timeoutMs")).toInt();
    const int limit = loopback ? 180000 : 60000;
    nr.setTransferTimeout(asked > 0 ? qMin(asked, limit) : limit);
    nr.setAttribute(QNetworkRequest::RedirectPolicyAttribute, req.value(QStringLiteral("follow")).toBool()
                    ? QNetworkRequest::NoLessSafeRedirectPolicy : QNetworkRequest::ManualRedirectPolicy);
    const QJsonObject headers = req.value(QStringLiteral("headers")).toObject();
    for (auto it = headers.begin(); it != headers.end(); ++it)
        nr.setRawHeader(it.key().toUtf8(), it.value().toString().toUtf8());
    const QByteArray method = req.value(QStringLiteral("method")).toString(QStringLiteral("GET")).toUtf8();
    // body: text, sent as UTF-8; bodyBase64: bytes, sent as they are (a
    // picture a Synergy connector uploads: runtime "Synergy connectors").
    const QJsonValue body = req.value(QStringLiteral("body"));
    const QJsonValue bodyBase64 = req.value(QStringLiteral("bodyBase64"));
    QNetworkReply *reply = bodyBase64.isString()
        ? m_network->sendCustomRequest(nr, method, QByteArray::fromBase64(bodyBase64.toString().toLatin1()))
        : body.isString()
        ? m_network->sendCustomRequest(nr, method, body.toString().toUtf8())
        : m_network->sendCustomRequest(nr, method);
    const bool binary = req.value(QStringLiteral("binary")).toBool();
    const QString progressId = req.value(QStringLiteral("progress")).toString();
    if (!progressId.isEmpty()) {
        m_progress.insert(progressId, { 0, -1 });
        QObject::connect(reply, &QNetworkReply::downloadProgress, this, [this, progressId](qint64 received, qint64 total) {
            if (m_progress.contains(progressId))
                m_progress[progressId] = { received, total };
        });
    }
    QPointer<QWebEngineUrlRequestJob> guard(job);
    QObject::connect(reply, &QNetworkReply::finished, this, [this, progressId]() { m_progress.remove(progressId); });
    QObject::connect(reply, &QNetworkReply::finished, reply, [reply, guard, binary]() {
        reply->deleteLater();
        if (!guard)
            return;
        const int status = reply->attribute(QNetworkRequest::HttpStatusCodeAttribute).toInt();
        if (status == 0) {
            QString code = QStringLiteral("ECONNRESET");
            switch (reply->error()) {
            case QNetworkReply::HostNotFoundError: code = QStringLiteral("ENOTFOUND"); break;
            case QNetworkReply::ConnectionRefusedError: code = QStringLiteral("ECONNREFUSED"); break;
            case QNetworkReply::TimeoutError: case QNetworkReply::OperationCanceledError: code = QStringLiteral("ETIMEDOUT"); break;
            case QNetworkReply::SslHandshakeFailedError: code = QStringLiteral("UNABLE_TO_VERIFY_LEAF_SIGNATURE"); break;
            default: break;
            }
            replyJson(guard, { { QStringLiteral("error"), reply->errorString() }, { QStringLiteral("code"), code } });
            return;
        }
        QJsonObject out;
        out[QStringLiteral("status")] = status;
        out[QStringLiteral("url")] = reply->url().toString();
        QJsonObject h;
        for (const auto &pair : reply->rawHeaderPairs())
            h[QString::fromUtf8(pair.first).toLower()] = QString::fromUtf8(pair.second);
        out[QStringLiteral("headers")] = h;
        const QByteArray data = reply->readAll();
        if (binary)
            out[QStringLiteral("bodyBase64")] = QString::fromLatin1(data.toBase64());
        else
            out[QStringLiteral("body")] = QString::fromUtf8(data);
        replyJson(guard, out);
    });
}

void RootfsSchemeHandler::proxyProgress(QWebEngineUrlRequestJob *job)
{
    const QString id = QUrlQuery(job->requestUrl()).queryItemValue(QStringLiteral("id"), QUrl::FullyDecoded);
    QJsonObject out;
    const auto it = m_progress.constFind(id);
    if (it != m_progress.constEnd()) {
        out[QStringLiteral("received")] = double(it->first);
        out[QStringLiteral("total")] = double(it->second);
    }
    replyJson(job, out);
}

void RootfsSchemeHandler::dropShare(QWebEngineUrlRequestJob *job, const QString &devicePath)
{
    if (!m_dropShare) {
        replyJson(job, { { QStringLiteral("returnValue"), false }, { QStringLiteral("errorText"), QStringLiteral("DropShare is not here") } });
        return;
    }
    const QUrlQuery q(job->requestUrl());
    if (devicePath == QLatin1String("/__phoenix/dropshare/file")) {
        auto *buffer = new QBuffer(job);
        buffer->setData(m_dropShare->fileData(q.queryItemValue(QStringLiteral("id")).toInt()));
        buffer->open(QIODevice::ReadOnly);
        job->reply("application/octet-stream", buffer);
        return;
    }
    replyJson(job, QJsonObject::fromVariantMap(m_dropShare->request(QJsonDocument::fromJson(
        q.queryItemValue(QStringLiteral("req"), QUrl::FullyDecoded).toUtf8()).object().toVariantMap())));
}

void RootfsSchemeHandler::requestStarted(QWebEngineUrlRequestJob *job)
{
    const QString devicePath = job->requestUrl().path();
    if (devicePath.startsWith(QLatin1String("/__phoenix/dropshare"))) {
        dropShare(job, devicePath);
        return;
    }
    if (devicePath == QLatin1String("/__phoenix/proxy")) {
        proxy(job);
        return;
    }
    if (devicePath == QLatin1String("/__phoenix/proxy/progress")) {
        proxyProgress(job);
        return;
    }
    if (devicePath == QLatin1String("/usr/share/phoenix/host.json")) {
        auto *buffer = new QBuffer(job);
        buffer->setData(m_rootfs->hostInfo());
        buffer->open(QIODevice::ReadOnly);
        job->reply("application/json;charset=utf-8", buffer);
        return;
    }
    if (devicePath == QLatin1String("/usr/share/phoenix/apps.json")) {
        auto *buffer = new QBuffer(job);
        buffer->setData(m_rootfs->launchPointsJson());
        buffer->open(QIODevice::ReadOnly);
        job->reply("application/json;charset=utf-8", buffer);
        return;
    }
    if (devicePath == QLatin1String("/__phoenix/snapshot")) {
        if (!m_snapshots) {
            replyJson(job, { { QStringLiteral("returnValue"), false }, { QStringLiteral("errorText"), QStringLiteral("No pictures here") } });
            return;
        }
        replyJson(job, m_snapshots->request(QJsonDocument::fromJson(
            QUrlQuery(job->requestUrl()).queryItemValue(QStringLiteral("req"), QUrl::FullyDecoded).toUtf8()).object()));
        return;
    }
    // A picture still being made is answered once it is there.
    const QString clean = QDir::cleanPath(devicePath);
    if (m_snapshots && m_snapshots->isPending(clean)) {
        QPointer<QWebEngineUrlRequestJob> guard(job);
        m_snapshots->whenReady(clean, [this, guard, clean](bool) {
            if (guard)
                serveFile(guard, clean);
        });
        return;
    }
    serveFile(job, devicePath);
}

void RootfsSchemeHandler::serveFile(QWebEngineUrlRequestJob *job, const QString &devicePath)
{
    const QString file = m_rootfs->resolve(devicePath);
    QFile f(file);
    if (file.isEmpty() || !QFileInfo(file).isFile() || !f.open(QIODevice::ReadOnly)) {
        job->fail(QWebEngineUrlRequestJob::UrlNotFound);
        return;
    }
    QByteArray data = f.readAll();
    QByteArray mime = QMimeDatabase().mimeTypeForFile(file, QMimeDatabase::MatchExtension).name().toLatin1();

    // App pages, and Enyo 1.0 pages an app opens as a window, get the webOS
    // runtime before any of their own scripts: on webOS every window of an
    // app had PalmSystem (WebAppMgr).
    if ((devicePath.startsWith(QLatin1String(kAppsPrefix)) || devicePath.startsWith(QLatin1String(kEnyoPrefix)))
        && file.endsWith(QLatin1String(".html"))) {
        // This run of phoenix-sim, for the runtime's state that lasts only
        // as long as the device is on (the battery: a boot starts with a
        // battery of its own, not the last run's simulated 4 %).
        static const QByteArray runTag = "<script>window.__phoenixRunId=\""
            + QByteArray::number(QDateTime::currentMSecsSinceEpoch()) + "\";</script>";
        const QByteArray tags = runTag + kRuntimeTag;
        const int head = data.toLower().indexOf("<head");
        const int close = head >= 0 ? data.indexOf('>', head) : -1;
        if (close >= 0)
            data.insert(close + 1, tags);
        else
            data.prepend(tags);
        mime = "text/html";
    }

    // The sources are UTF-8; without a charset Chromium reads scripts as Latin-1.
    if (mime.startsWith("text/") || mime.endsWith("javascript") || mime.endsWith("json") || mime.endsWith("+xml"))
        mime += ";charset=utf-8";

    auto *buffer = new QBuffer(job);
    buffer->setData(data);
    buffer->open(QIODevice::ReadOnly);
    job->reply(mime, buffer);
}
#endif
