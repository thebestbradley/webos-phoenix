// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0

#include "imagetools.h"

#include <QBuffer>
#include <QByteArray>
#include <QColor>
#include <QUrl>

#include <algorithm>
#include <cmath>

QString ImageTools::pngBase64(const QImage &image) const
{
    if (image.isNull())
        return QString();
    QByteArray bytes;
    QBuffer buffer(&bytes);
    buffer.open(QIODevice::WriteOnly);
    if (!image.save(&buffer, "PNG"))
        return QString();
    return QString::fromLatin1(bytes.toBase64());
}

QString ImageTools::dominantColor(const QString &source) const
{
    // A data: URL (a Canvas's toDataURL; an icon a page gave inline).
    if (source.startsWith(QLatin1String("data:"))) {
        const int comma = source.indexOf(QLatin1Char(','));
        if (comma < 0 || !source.left(comma).endsWith(QLatin1String(";base64")))
            return QString();
        QImage image;
        image.loadFromData(QByteArray::fromBase64(source.mid(comma + 1).toLatin1()));
        return image.isNull() ? QString() : dominantColor(image);
    }
    QString path = source;
    if (source.startsWith(QLatin1String("file:")))
        path = QUrl(source).toLocalFile();
    else if (source.startsWith(QLatin1String("qrc:")))
        path = QLatin1Char(':') + QUrl(source).path();
    QImage image(path);
    if (image.isNull())
        return QString();
    return dominantColor(image);
}

QString ImageTools::dominantColor(const QImage &source)
{
    if (source.isNull())
        return QString();
    const QImage image = source.scaled(48, 48, Qt::IgnoreAspectRatio, Qt::SmoothTransformation)
                             .convertToFormat(QImage::Format_ARGB32);
    const int Bins = 24;
    double weight[Bins] = {};
    double r[Bins] = {}, g[Bins] = {}, b[Bins] = {};
    for (int y = 0; y < image.height(); ++y) {
        const QRgb *line = reinterpret_cast<const QRgb *>(image.constScanLine(y));
        for (int x = 0; x < image.width(); ++x) {
            const QColor c = QColor::fromRgba(line[x]);
            const double a = c.alphaF();
            const double s = c.hsvSaturationF(), v = c.valueF();
            // Nearly clear, grey, black or white: not the icon's colour.
            if (a < 0.5 || s < 0.25 || v < 0.2)
                continue;
            const int bin = std::min(Bins - 1, std::max(0, int(c.hsvHueF() * Bins)));
            const double w = a * s * v;
            weight[bin] += w;
            r[bin] += w * c.redF();
            g[bin] += w * c.greenF();
            b[bin] += w * c.blueF();
        }
    }
    const int best = int(std::max_element(weight, weight + Bins) - weight);
    if (weight[best] <= 0)
        return QStringLiteral("#ffffff");
    double cr = r[best] / weight[best], cg = g[best] / weight[best], cb = b[best] / weight[best];
    // At full value: an LED's brightness is set apart from its colour.
    const double top = std::max(cr, std::max(cg, cb));
    if (top > 0) {
        cr /= top;
        cg /= top;
        cb /= top;
    }
    return QColor::fromRgbF(float(cr), float(cg), float(cb)).name(QColor::HexRgb);
}
