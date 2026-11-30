// Phoenix compat: a contact's own tones (docs/M6-PLAN.md F4; the
// community's "SMS Tone per Contact" and ringtone-per-contact patches).
//
// Edit gains a Tones group above Delete: Ringtone (the person's own
// ringtone, com.palm.person ringtone, which Phone already rings with) and
// Message tone (what Messaging's notification of a text from them plays).
// The released app has Edit.ringtoneClick but no view behind it (its
// Ringtones.js is missing, see that file), so the picker here is a
// PopupSelect of "Default", the system's tones and the ringtones
// (com.palm.systemservice ringtone/listRingtones).
//
// The ringtone is saved with the person. The message tone lives beside it
// in org.webosphoenix.contacttone:1 {personId, messageTone: {name,
// location}}: the contacts framework saves the person whole from the
// fields it knows (Person.getDBObject), so a field of Phoenix's own on the
// person would not survive the next edit. It is written once the person is
// saved (doneUpdateContact), when the person has its id.
//
// Phoenix's notification light (docs/CLICKS-COMMUNICATOR.md, 2): a Light
// colour row in the same group, kept in the same record (lightColor:
// "#rrggbb"); a text or a missed call from the person lights the light in
// it, before the app's colour. The palette is Settings' (Notification
// light's LIGHT_COLORS).

/*global enyo, $L, Edit, PalmCall */
(function () {
    "use strict";

    var TONE_KIND = "org.webosphoenix.contacttone:1";
    // The alert and notification tones LunaSysMgr shipped, before the ringtones.
    var LIGHT_COLORS = [
        { name: "White", value: "#ffffff" }, { name: "Red", value: "#ff3b30" }, { name: "Orange", value: "#ff9500" },
        { name: "Yellow", value: "#ffcc00" }, { name: "Green", value: "#34c759" }, { name: "Teal", value: "#00c7be" },
        { name: "Blue", value: "#007aff" }, { name: "Purple", value: "#af52de" }, { name: "Pink", value: "#ff2d55" }
    ];
    var SYSTEM_TONES = [
        { name: "Alert", fullPath: "/usr/palm/sounds/alert.wav" },
        { name: "Notification", fullPath: "/usr/palm/sounds/notification.wav" }
    ];

    function db(method, params) {
        return PalmCall.call("palm://com.palm.db/", method, params);
    }

    var edit = Edit.prototype;
    var create = edit.create, renderContact = edit.renderContact, doneUpdateContact = edit.doneUpdateContact;

    edit.create = function () {
        create.apply(this, arguments);
        var before = this.$.deleteButton, box = before.container;
        box.createComponent({name: "phoenixTones", kind: "RowGroup", caption: $L("Tones"), components: [
            {name: "phoenixRingtoneRow", kind: "Item", layoutKind: "HFlexLayout", align: "center", tapHighlight: true,
                onclick: "phoenixPickRingtone", components: [
                    {content: $L("Ringtone"), flex: 1},
                    {name: "phoenixRingtoneName", className: "phoenix-tone-name"}
                ]},
            {name: "phoenixMessageToneRow", kind: "Item", layoutKind: "HFlexLayout", align: "center", tapHighlight: true,
                onclick: "phoenixPickMessageTone", components: [
                    {content: $L("Message tone"), flex: 1},
                    {name: "phoenixMessageToneName", className: "phoenix-tone-name"}
                ]},
            {name: "phoenixLightRow", kind: "Item", layoutKind: "HFlexLayout", align: "center", tapHighlight: true,
                onclick: "phoenixPickLight", components: [
                    {content: $L("Light colour"), flex: 1},
                    {name: "phoenixLightSwatch", className: "phoenix-light-swatch"},
                    {name: "phoenixLightName", className: "phoenix-tone-name"}
                ]}
        ]}, {owner: this});
        // Above Delete.
        var kids = box.children, group = this.$.phoenixTones;
        kids.splice(kids.indexOf(group), 1);
        kids.splice(kids.indexOf(before), 0, group);
        this.createComponent({name: "phoenixToneMenu", kind: "PopupSelect", onSelect: "phoenixToneSelected"}, {owner: this});
        this.phoenixTones = [];
        var that = this;
        PalmCall.call("palm://com.palm.systemservice/ringtone/", "listRingtones", {}).then(function (f) {
            var r = f.result || {};
            that.phoenixTones = SYSTEM_TONES.concat(r.ringtones || []);
        });
        db("putKind", {id: TONE_KIND, owner: "com.palm.app.contacts", indexes: [{name: "personId", props: [{name: "personId"}]}]});
        // Phone reads the light colour for a missed call's notification (its
        // lib/hooks.ts contactLightColor), and Messaging's service the tone
        // and the colour for a text: theirs to read, not to change.
        db("putPermissions", {permissions: ["org.webosphoenix.phone", "org.webosphoenix.messaging", "com.palm.app.messaging"].map(function (caller) {
            return {type: "db.kind", object: TONE_KIND, caller: caller, operations: {read: "allow"}};
        })});
    };

    edit.renderContact = function () {
        renderContact.apply(this, arguments);
        var rt = this.person.getRingtone();
        this.phoenixRingtone = rt && rt.getLocation() ? {name: rt.getName(), fullPath: rt.getLocation()} : null;
        this.phoenixMessageTone = null;
        this.phoenixMessageToneChanged = false;
        // Which of the two the user picked: the lookup below fills only the
        // other, and saving keeps the other from the saved record (Codex on
        // #162: a colour picked before the lookup came back lost the tone).
        this.phoenixToneTouched = false;
        this.phoenixLightTouched = false;
        this.phoenixLightColor = "";
        this.phoenixShowTones();
        var id = this.person.getId(), that = this;
        if (id) {
            db("find", {query: {from: TONE_KIND, where: [{prop: "personId", op: "=", val: id}]}}).then(function (f) {
                var t = (f.result && f.result.results || [])[0];
                if (t && t.messageTone && t.messageTone.location && !that.phoenixToneTouched) {
                    that.phoenixMessageTone = {name: t.messageTone.name, fullPath: t.messageTone.location};
                }
                if (t && typeof t.lightColor === "string" && !that.phoenixLightTouched) {
                    that.phoenixLightColor = t.lightColor;
                }
                that.phoenixShowTones();
            });
        }
    };

    edit.phoenixShowTones = function () {
        this.$.phoenixRingtoneName.setContent(this.phoenixRingtone ? this.phoenixRingtone.name : $L("Default"));
        this.$.phoenixMessageToneName.setContent(this.phoenixMessageTone ? this.phoenixMessageTone.name : $L("Default"));
        var light = this.phoenixLightColor, named = null;
        LIGHT_COLORS.forEach(function (c) {
            if (c.value === light) {
                named = c;
            }
        });
        this.$.phoenixLightName.setContent(named ? $L(named.name) : light ? light : $L("App's colour"));
        this.$.phoenixLightSwatch.applyStyle("background-color", light || "transparent");
        this.$.phoenixLightSwatch.setShowing(!!light);
    };

    edit.phoenixPickLight = function () {
        this.phoenixPicking = "light";
        var items = [{caption: $L("App's colour"), value: ""}];
        LIGHT_COLORS.forEach(function (c) {
            items.push({caption: $L(c.name), value: c.value});
        });
        this.$.phoenixToneMenu.setItems(items);
        this.$.phoenixToneMenu.openAtCenter();
    };

    edit.phoenixOpenToneMenu = function (which, current) {
        this.phoenixPicking = which;
        var items = [{caption: $L("Default"), value: ""}];
        this.phoenixTones.forEach(function (t) {
            items.push({caption: t.name, value: t.fullPath});
        });
        this.$.phoenixToneMenu.setItems(items);
        this.$.phoenixToneMenu.openAtCenter();
    };
    edit.phoenixPickRingtone = function () {
        this.phoenixOpenToneMenu("ringtone");
    };
    edit.phoenixPickMessageTone = function () {
        this.phoenixOpenToneMenu("message");
    };
    // inSelected: the menu's item (as Edit.onPhotoMenuSelect takes it).
    edit.phoenixToneSelected = function (inSender, inSelected) {
        var inValue = inSelected && inSelected.getValue ? inSelected.getValue() : inSelected;
        if (this.phoenixPicking === "light") {
            this.phoenixLightColor = inValue || "";
            this.phoenixLightTouched = true;
            this.phoenixMessageToneChanged = true;
            this.phoenixShowTones();
            return;
        }
        var tone = null;
        this.phoenixTones.forEach(function (t) {
            if (t.fullPath === inValue) {
                tone = t;
            }
        });
        if (this.phoenixPicking === "ringtone") {
            this.phoenixRingtone = tone;
            var rt = this.person.getRingtone();
            rt.setName(tone ? tone.name : "");
            rt.setLocation(tone ? tone.fullPath : "");
            this.newPersonIsDirty = true;
        } else {
            this.phoenixMessageTone = tone;
            this.phoenixToneTouched = true;
            this.phoenixMessageToneChanged = true;
        }
        this.phoenixShowTones();
    };

    // Saved: the message tone, now that the person has its id.
    edit.doneUpdateContact = function () {
        var id = this.person.getId(), tone = this.phoenixMessageTone, light = this.phoenixLightColor, args = arguments, that = this;
        var toneTouched = this.phoenixToneTouched, lightTouched = this.phoenixLightTouched;
        if (!id || !this.phoenixMessageToneChanged) {
            return doneUpdateContact.apply(this, args);
        }
        this.phoenixMessageToneChanged = false;
        this.phoenixToneTouched = false;
        this.phoenixLightTouched = false;
        db("find", {query: {from: TONE_KIND, where: [{prop: "personId", op: "=", val: id}]}}).then(function (f) {
            var saved = f.result && f.result.results || [];
            var old = saved.map(function (t) { return t._id; });
            // What the user didn't pick stays as saved.
            if (!toneTouched && saved[0] && saved[0].messageTone && saved[0].messageTone.location) {
                tone = {name: saved[0].messageTone.name, fullPath: saved[0].messageTone.location};
            }
            if (!lightTouched && saved[0] && typeof saved[0].lightColor === "string") {
                light = saved[0].lightColor;
            }
            var next = old.length ? db("del", {ids: old}) : null;
            // The record holds both: the message tone and the light colour.
            var put = function () {
                if (!tone && !light) {
                    return null;
                }
                var rec = {_kind: TONE_KIND, personId: id};
                if (tone) {
                    rec.messageTone = {name: tone.name, location: tone.fullPath};
                }
                if (light) {
                    rec.lightColor = light;
                }
                return db("put", {objects: [rec]});
            };
            if (next) {
                next.then(function () { put(); });
            } else {
                put();
            }
        });
        return doneUpdateContact.apply(this, args);
    };
}());
