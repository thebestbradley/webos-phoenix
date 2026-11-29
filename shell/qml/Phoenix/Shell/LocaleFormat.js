// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The device's language and region for the shell, and its dates and times
// in that locale's formats.
//
// The device's locale is the system setting localeInfo {locales: {UI, FMT},
// clock, timezone}: UI the language ("de-DE"), FMT the region whose formats
// dates, times and numbers take. luna-sysmgr read it from
// com.palm.systemservice getPreferences {keys: ["localeInfo"], subscribe}
// (luna-sysmgr-common Src/base/settings/LocalePreferences.cpp:404-407,
// getLocaleInfoCallback :550-651) and made UI Qt's default locale
// (QLocale::setDefault, :299 and :602); webOS OSE keeps it in
// com.webos.settingsservice (luna-surfacemanager's SystemSettings.qml
// subscribes there), where Phoenix's Settings > Language & Region and First
// Use write it. Without one: en-US (s_defaultLocale "en_us",
// LocalePreferences.cpp:36).
//
// The formats are the locale's own (Qt's CLDR data), never the host's: the
// status bar's short date is the locale's short date
// (StatusBarClock.cpp:223, Qt::DefaultLocaleShortDate); the clock is 12 h
// without a leading zero or 24 h as the timeFormat preference says
// (StatusBarClock::tick :195-210, ClockWindow::tick :133-145, timeFormat
// from LocalePreferences.cpp:527-533), in the locale's separator and digits.

.pragma library

var DEFAULT_TAG = "en-US";

// A tag in either form ("de-DE", "de_de", "zh-Hant-TW"): {language, script,
// region}, or null. As the runtime's localeParts (phoenix-runtime.js).
function parts(tag) {
    var list = String(tag || "").replace(/_/g, "-").split("-");
    var language = (list.shift() || "").toLowerCase();
    if (!/^[a-z]{2,3}$/.test(language))
        return null;
    var out = { language: language, script: "", region: "" };
    list.forEach(function(x) {
        if (!out.script && !out.region && /^[A-Za-z]{4}$/.test(x))
            out.script = x.charAt(0).toUpperCase() + x.slice(1).toLowerCase();
        else if (!out.region && /^([A-Za-z]{2}|[0-9]{3})$/.test(x))
            out.region = x.toUpperCase();
    });
    return out;
}

// The BCP 47 tag ("de-DE"), or "" for something that is not one.
function tag(t) {
    var p = parts(t);
    return p ? p.language + (p.script ? "-" + p.script : "") + (p.region ? "-" + p.region : "") : "";
}

// Qt's name for it ("de_DE"), for Qt.locale() and the translator.
function qtName(t) {
    var p = parts(t);
    if (!p)
        p = parts(DEFAULT_TAG);
    return p.language + (p.script ? "_" + p.script : "") + (p.region ? "_" + p.region : "");
}

// localeInfo's language: locales.UI, else en-US.
function uiTag(info) {
    var l = info && info.locales;
    return tag(l && l.UI) || DEFAULT_TAG;
}

// The locale dates and times are written in: locales.FMT (the region
// Settings > Language & Region picks, whose formats it shows), else UI.
function formatTag(info) {
    var l = info && info.locales;
    return tag(l && l.FMT) || uiTag(info);
}

// Right to left: the languages written in a right-to-left script, or the
// script the tag names (the runtime's localeDirection; luna-surfacemanager's
// SystemSettings.qml l10n.isRTL takes he, ar, ur, ku and fa).
function isRightToLeft(t) {
    var p = parts(t);
    if (!p)
        return false;
    if (p.script)
        return /^(Arab|Hebr|Thaa|Syrc|Nkoo|Adlm|Rohg|Mand|Samr|Mend|Yezi)$/.test(p.script);
    return /^(ar|he|iw|fa|ur|ps|yi|ji|ckb|sd|ug|dv)$/.test(p.language);
}

// Qt's Locale for a tag.
function locale(t) {
    return Qt.locale(qtName(t));
}

// A Qt date/time format as its parts, the way QLocale::toString reads it:
// {kind: "quote", text: "'h'"} for quoted text ('...', '' a quote), kind
// "ampm" for a day period ("AP", "ap", "Ap", "aP", "A", "a"), the letter
// for a run of one ASCII letter ("HH": kind "H", "mm": kind "m"), and
// "text" for the rest (separators, spaces, other scripts' words). Only
// d M y h H m s z t and the day period are tokens; other letters print
// as they are, and quoted text never counts.
function formatParts(f) {
    var s = String(f), out = [];
    function text(c) {
        var last = out[out.length - 1];
        if (last && last.kind === "text")
            last.text += c;
        else
            out.push({ kind: "text", text: c });
    }
    for (var i = 0; i < s.length;) {
        var c = s.charAt(i);
        if (c === "'") {
            // To the closing quote ("''" inside is a quote, not the end).
            var end = i + 1;
            while (end < s.length) {
                if (s.charAt(end) === "'") {
                    if (s.charAt(end + 1) === "'") { end += 2; continue; }
                    break;
                }
                ++end;
            }
            out.push({ kind: "quote", text: s.slice(i, end + 1) });
            i = end + 1;
        } else if (c === "a" || c === "A") {
            var n = /[pP]/.test(s.charAt(i + 1)) ? 2 : 1;
            out.push({ kind: "ampm", text: s.substr(i, n) });
            i += n;
        } else if (/[A-Za-z]/.test(c)) {
            var j = i;
            while (s.charAt(j) === c)
                ++j;
            out.push({ kind: c, text: s.slice(i, j) });
            i = j;
        } else {
            text(c);
            ++i;
        }
    }
    return out;
}

function joinParts(parts) {
    return parts.map(function(p) { return p.text; }).join("");
}

// A format without its day-period tokens, wherever they are: after the
// minutes ("h:mm AP", en-US), before the hour ("Ap h:mm", ko-KR) or
// against it with no space ("Aph:mm", zh-TW, zh-HK, yue-HK), with the
// spaces beside them; a token between two parts leaves one space. Quoted
// text stays.
function withoutDayPeriod(f) {
    var parts = formatParts(f), out = "";
    for (var i = 0; i < parts.length; ++i) {
        var p = parts[i];
        if (p.kind !== "ampm") {
            out += p.text;
            continue;
        }
        var before = /\s$/.test(out);
        out = out.replace(/\s+$/, "");
        var next = parts[i + 1];
        if (next && next.kind === "text" && /^\s/.test(next.text)) {
            var rest = next.text.replace(/^\s+/, "");
            if (before && out && (rest || i + 2 < parts.length))
                out += " ";
            parts[i + 1] = { kind: "text", text: rest };
        }
    }
    return out.trim();
}

// The locale's short time format as a clock: the seconds left out, the
// hour 12 h without a leading zero ("h", as StatusBarClock::tick dropped
// the '0' of "%I") or 24 h (the locale's own "H" or "HH", else "HH" as
// "%H"). 12 h keeps an AM/PM marker (Qt counts "h" in 12 h only beside
// one); clock() takes its text out again. The marker is "Ap", the
// locale's amText/pmText as they are; "AP" upper-cases them (qlocale.cpp,
// QCalendarBackend::dateTimeToString), Spanish's "p. m." becoming "P. M.",
// which clock(), looking for pmText, would not find. Only the format's
// tokens change, never its quoted text ("HH 'h' mm", fr-CA; "H'h'mm", oc).
function clockFormat(t, twentyFourHour) {
    var parts = formatParts(withoutDayPeriod(locale(t).timeFormat(1 /* Locale.ShortFormat */)));
    // The seconds, with the separator before them.
    var kept = [];
    parts.forEach(function(p) {
        if (p.kind !== "s") {
            kept.push(p);
            return;
        }
        var last = kept[kept.length - 1];
        if (last && last.kind === "text" && /^[\s:.]*$/.test(last.text))
            kept.pop();
    });
    var hour = -1;
    for (var i = 0; i < kept.length && hour < 0; ++i)
        if (kept[i].kind === "h" || kept[i].kind === "H")
            hour = i;
    if (hour >= 0) {
        if (!twentyFourHour)
            kept[hour] = { kind: "h", text: "h" };
        else if (kept[hour].kind === "h")
            kept[hour] = { kind: "H", text: "HH" };
    }
    var f = joinParts(kept).trim();
    return twentyFourHour ? f : f + " Ap";
}

// The zero of each of Unicode's decimal-digit blocks (category Nd, ten
// digits in a row from 0), from Qt 6.11.3's Unicode data
// (QChar::category == Number_DecimalDigit and digitValue 0): Arabic-Indic,
// Extended Arabic-Indic, NKo, Devanagari, Bengali, ..., Thai, Lao,
// Tibetan, Myanmar, Khmer, Ol Chiki, Meetei Mayek, Chakma, Adlam and the
// rest. Qt's locales use twelve of them (QLocale::zeroDigit).
var DIGIT_ZEROS = [
    0x0660, 0x06F0, 0x07C0, 0x0966, 0x09E6, 0x0A66, 0x0AE6, 0x0B66, 0x0BE6, 0x0C66,
    0x0CE6, 0x0D66, 0x0DE6, 0x0E50, 0x0ED0, 0x0F20, 0x1040, 0x1090, 0x17E0, 0x1810,
    0x1946, 0x19D0, 0x1A80, 0x1A90, 0x1B50, 0x1BB0, 0x1C40, 0x1C50, 0xA620, 0xA8D0,
    0xA900, 0xA9D0, 0xA9F0, 0xAA50, 0xABF0, 0xFF10, 0x104A0, 0x10D30, 0x10D40, 0x11066,
    0x110F0, 0x11136, 0x111D0, 0x112F0, 0x11450, 0x114D0, 0x11650, 0x116C0, 0x116D0, 0x116DA,
    0x11730, 0x118E0, 0x11950, 0x11BF0, 0x11C50, 0x11D50, 0x11DA0, 0x11DE0, 0x11F50, 0x16130,
    0x16A60, 0x16AC0, 0x16B50, 0x16D70, 0x1CCF0, 0x1D7CE, 0x1D7D8, 0x1D7E2, 0x1D7EC, 0x1D7F6,
    0x1E140, 0x1E2F0, 0x1E4F0, 0x1E5F1, 0x1E950, 0x1FBF0
];

// The European digits for a string in any script's (Arabic-Indic,
// Devanagari, Myanmar, Adlam, ...; a code point at a time, so the digits
// beyond U+FFFF count), and without the direction marks: the lock
// screen's clock is pictures of 0-9.
function latinDigits(s) {
    var str = String(s), out = "";
    for (var i = 0; i < str.length;) {
        var code = str.codePointAt(i);
        var ch = String.fromCodePoint(code);
        i += ch.length;
        if (code === 0x200E || code === 0x200F || code === 0x061C)
            continue;
        for (var z = 0; z < DIGIT_ZEROS.length; ++z) {
            if (code >= DIGIT_ZEROS[z] && code <= DIGIT_ZEROS[z] + 9) {
                ch = String(code - DIGIT_ZEROS[z]);
                break;
            }
        }
        out += ch;
    }
    return out;
}

// The clock: "9:41" (12 h), "21:41" (24 h); "21.41" in Finnish, "٩:٤١" in
// Arabic.
function clock(date, t, twentyFourHour) {
    var l = locale(t);
    var text = date.toLocaleTimeString(l, clockFormat(t, twentyFourHour));
    if (twentyFourHour)
        return text;
    // The marker the status bar and lock screen never showed.
    var marker = date.getHours() < 12 ? l.amText : l.pmText;
    var at = marker ? text.lastIndexOf(marker) : -1;
    if (at >= 0)
        text = text.slice(0, at) + text.slice(at + marker.length);
    return text.replace(/[\s\u200E\u200F\u061C]+$/, "").replace(/^[\s\u200E\u200F\u061C]+/, "");
}

// The lock screen's clock (ClockWindow::tick, ClockWindow.cpp:133-145:
// the hour and minutes in pictures of 0-9 and the colon): the clock's
// hour and minutes in European digits, with the locale's separator
// between them where it is a colon or a full stop ("21.41" in Finnish),
// else a colon ("9h41", oc); the words some locales write around them ("Kl. 9.41", nds;
// "9 h 41", fr-CA; "ཆུ་ཚོད་ 9 སྐར་མ་ 41", dz) stay in the status bar.
function lockClock(date, t, twentyFourHour) {
    var s = latinDigits(clock(date, t, twentyFourHour));
    var m = s.match(/([0-9]+)([^0-9]*)([0-9]+)/);
    if (!m)
        return "";
    var sep = m[2].trim();
    return m[1] + (sep === "." ? "." : ":") + m[3];
}

// The locale's short date (StatusBarClock::tick on the lock screen,
// Qt::DefaultLocaleShortDate): "6/6/09", "06.06.09".
function shortDate(date, t) {
    var l = locale(t);
    return date.toLocaleDateString(l, l.dateFormat(1 /* Locale.ShortFormat */));
}

// The locale's long date (the system menu's DateElement):
// "Saturday, June 6, 2009", "Samstag, 6. Juni 2009".
function longDate(date, t) {
    var l = locale(t);
    return date.toLocaleDateString(l, l.dateFormat(0 /* Locale.LongFormat */));
}

// A long date format without its year: the year and the words or marks
// that went with it ("dddd, MMMM d, yyyy" -> "dddd, MMMM d";
// "dddd, d 'de' MMMM 'de' yyyy" -> "dddd, d 'de' MMMM";
// "yyyy年M月d日dddd" -> "M月d日dddd").
function withoutYear(f) {
    var out = String(f)
        .replace(/^y+\s*[年년]?\s*/, "")
        .replace(/[\s,،.\/\-]*('[^']*'\s*)?y+\s*[年년]?\.?\s*$/, "")
        .replace(/[\s,،]*y+\s*[年년]?/, "");
    return out.trim();
}

// The weekday, month and day (the lock screen's date under the clock):
// "Saturday, June 6", "Samstag, 6. Juni", "6月6日土曜日".
function dayAndMonth(date, t) {
    var l = locale(t);
    return date.toLocaleDateString(l, withoutYear(l.dateFormat(0 /* Locale.LongFormat */)));
}
