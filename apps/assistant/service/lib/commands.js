// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// What the Assistant can do: the commands the grammar recognises,
// which the on-device model (and a cloud model, when the user allows it)
// choose among as tools. Each does what the apps themselves do, with the
// same Luna calls and the same db8 records, so what the assistant makes
// shows in the app at once:
//
//   call         Phone {number, dial: true} (apps/phone)
//   text         org.webosports.service.messaging putMessage, an SMS in the
//                outbox (@phoenix/luna messaging.sendSms); without words,
//                Messaging's compose {to, name}
//   readMessages the last message received (com.palm.smsmessage:1, inbox)
//   email        com.palm.smtp sendMail {accountId, email}, as the Email app
//                sends (com.palm.app.email data/mail.js:139-145); without a
//                body, Email's compose {recipients, summary}
//                (compose/source/Composition.js:428-490)
//   searchEmail  com.palm.email:1 by its words, or the unread ones
//   event        a com.palm.calendarevent:1 in the first calendar that can
//                take one, shaped as the Calendar app saves it
//                (com.palm.app.calendar app/shared/CalendarEvent.js:258-268;
//                rrule as app/edit/RepeatView.js writes it)
//   agenda       com.palm.calendarevent:1, repeats expanded (lib/dates.js)
//   timer        an activity (com.palm.activitymanager) whose callback opens
//                the Assistant app with {timerDone}; it rings there.
//                timerStatus, timerCancel: the timers the assistant started
//   stopwatch    kept by the assistant (webOS's Clock had none)
//   alarm        the Clock's own alarm: a com.palm.clock.alarm:1 record and
//                the activity the Clock schedules for it (com.palm.app.clock
//                utility/alarmdbmanager.js:91-104, utility/activitymanager.js:58-82);
//                repeats "daily", "weekdays", "weekends" (main/alarmedit.js:36-40)
//   alarmList, alarmManage  the Clock's alarms listed, turned off, deleted
//   reminder     a task in Tasks (com.palm.task:1) with its reminder activity
//                (@phoenix/luna tasks.save / scheduleReminder)
//   task         a task in a list of Tasks (com.palm.tasklist:1, made if new)
//   note         a memo (com.palm.note:1), placed first on the Memos wall as
//                the Memos app places a new one (com.palm.app.notes
//                app/agents/GridAgent.js:91-97, app/models/Memo.js:98-180),
//                its text HTML-escaped as Memos keeps it (lib/memotext.js)
//   findNotes    com.palm.note:1 by its words (the words Memos shows)
//   searchPhone  the user's things by what they mean (lib/commands-search.js:
//                org.webosphoenix.service.index), and the same for findNotes,
//                searchEmail, findFiles and photos when no item has the words
//   contactAdd   a local contact and its person (com.palm.contact.palmprofile:1,
//                com.palm.person:1), as the contacts linker builds them
//   contactInfo  a contact's number, email, address or birthday
//   toggle       Wi-Fi (com.webos.service.wifi setstate), Bluetooth
//                (bluetooth2 adapter/setState), airplane mode
//                (connectionmanager setstate offlineMode), the flashlight
//                (org.webosports.service.torch set), the ringer (the ringtone
//                stream's volume to 0 and back: a phone with no ringer
//                switch), Do Not Disturb (the ringer off: webOS's mute switch)
//   media        play, pause, next, previous: the media keys
//                (org.webosphoenix.system mediaKey, the same events as
//                com.palm.keys /media; the player with the audio focus acts)
//   volume       com.webos.service.audio master/getVolume, setVolume, muteVolume
//   brightness   com.palm.display control/setProperty {maximumBrightness}
//                (luna-sysmgr DisplayManager.cpp setMaximumBrightness)
//   screenshot   com.palm.systemmanager takeScreenShot (luna-sysmgr
//                SystemService.cpp cbTakeScreenShot)
//   lock         com.palm.display control/setState {state: "off"}: the
//                screen goes off and locks, as the power key does
//   battery      com.palm.power batteryStatusQuery, chargerStatusQuery
//   settings     Settings {page}
//   open         applicationManager launch
//   navigate     the place (the closest of a kind: "the nearest pharmacy";
//                a name, nearest first: "Starbucks") and the time there by
//                Valhalla, as a card; Maps behind on {destination}
//                (Start Navigation: {destination, navigate: true})
//   nearby       the closest places of a kind (lib/nearby.js, as Maps
//                finds them) as cards, each opening Maps on itself; Maps
//                behind on {nearby}
//   distance     Open-Meteo's geocoder and where the device is
//   photos       com.palm.media.image.file:1 taken on those days, opened in
//                Photos {imageList}
//   play         Music {play: query}
//   weather      Open-Meteo (the Weather app's server) for a named place or
//                where the device is (com.webos.service.location)
//   convert      lib/units.js; currencies with Frankfurter's rates (the
//                European Central Bank's), online
//   worldTime    lib/places.js, else Open-Meteo's geocoder (its time zone)
//   calculate    lib/arith.js
//   time         the clock
//   search       the browser, with Just Type's default engine
//   undo         takes back what the assistant just made (read back first)
//   app:<key>    a command an app declared (lib/grammar.js), launched with
//                {<launchParam>: text}
//
// Each command: {id, title, description, parameters (JSON Schema, for the
// models' tool calling), risk}. risk "send", "delete" and "call" are read
// back and confirmed before they run, whichever layer chose them (and an
// alarm deletion, whose risk depends on what is asked).
//
//   prepare(command, args, env) -> {args, confirm?, reply?, awaiting?}
//       resolves contacts, apps, lists and alarms; reply: it cannot run
//       (said why); confirm: what to ask before running; awaiting: what is
//       missing, asked for (the next words fill it)
//   run(command, args, env) -> {text, data?, open?: {appId, params, title},
//       undo?: {...}}: open is the app to offer ("Open Calendar"), undo
//       what takes it back

"use strict";

var arith = require("./arith");
var D = require("./dates");
var units = require("./units");
var places = require("./places");
var nearbyLib = require("./nearby");
var emergency = require("./emergency");
var memoText = require("./memotext");

var CLOCK_APP = "com.palm.app.clock";
var CALENDAR_APP = "com.palm.app.calendar";
var TASKS_APP = "org.webosphoenix.tasks";
var MEMOS_APP = "com.palm.app.notes";
var CONTACTS_APP = "com.palm.app.contacts";
var EMAIL_APP = "com.palm.app.email";
var MESSAGING_APP = "org.webosphoenix.messaging";
var PHOTOS_APP = "org.webosphoenix.photos";
var SETTINGS_APP = "org.webosphoenix.settings";
var MAPS_APP = "org.webosphoenix.maps";
var ASSISTANT_APP = "org.webosphoenix.assistant";
var MARKETPLACE_APP = "org.webosphoenix.marketplace";
var HELP_APP = "org.webosphoenix.help";
var FILES_APP = "org.webosphoenix.files";
var AM = "luna://com.palm.activitymanager/";
var DB = "luna://com.palm.db/";
var AUDIO = "luna://com.webos.service.audio/";
var SYSTEM_SERVICE = "luna://com.webos.service.systemservice/";
var VPN = "luna://com.webos.service.vpn/";
var FILES = "luna://org.webosphoenix.filemanager/";

var S = { type: "string" }, I = { type: "integer" }, B = { type: "boolean" };
var WHEN = { type: "string", description: "When, as said (\"tomorrow at 3pm\", \"next Tuesday at noon\", \"in 2 hours\") or ISO 8601 local time" };
var BUILT_IN = [
    { id: "call", title: "Phone calls", risk: "call", description: "Phone a contact or a number.",
      parameters: { type: "object", properties: { who: { type: "string", description: "Contact name" }, number: { type: "string", description: "Phone number, if no contact" }, label: { type: "string", enum: ["", "mobile", "home", "work"] } } } },
    { id: "text", title: "Text messages", risk: "send", description: "Send a text message (SMS) to a contact, or a chat message on Jabber, Matrix, Delta Chat or Telegram.",
      parameters: { type: "object", properties: { who: { type: "string", description: "Contact name or number (or their address on the chat network)" }, message: { type: "string", description: "The words to send" },
        via: { type: "string", enum: ["", "sms", "jabber", "matrix", "deltachat", "telegram"], description: "The chat network, if the person asked for one; empty for a text message" } }, required: ["who"] } },
    { id: "readMessages", title: "Reading messages", risk: "read", description: "Read the last text message received, from anyone or from a contact, or the unread ones.",
      parameters: { type: "object", properties: { who: { type: "string", description: "Contact name; empty for anyone" }, unread: B } } },
    { id: "email", title: "Email", risk: "send", description: "Send an email to a contact (read back first); without a body, open a new email to them.",
      parameters: { type: "object", properties: { who: { type: "string", description: "Contact name or email address" }, subject: S, body: S }, required: ["who"] } },
    { id: "searchEmail", title: "Searching email", risk: "read", description: "Find emails by words, or from someone, or the unread ones.",
      parameters: { type: "object", properties: { query: S, from: { type: "boolean", description: "query is who it is from" }, unread: B } } },
    { id: "event", title: "Calendar events", risk: "change", description: "Add an event to the calendar.",
      parameters: { type: "object", properties: { title: S, start: WHEN, end: { type: "string", description: "When it ends, as said or ISO 8601" },
        duration_minutes: I, all_day: B, location: S, invitees: { type: "array", items: S, description: "Contact names" },
        repeat: { type: "string", enum: ["", "daily", "weekdays", "weekends", "weekly", "monthly", "yearly"] } }, required: ["title", "start"] } },
    { id: "agenda", title: "Calendar agenda", risk: "read", description: "Tell what is on the calendar: a day, a week, the next event, or when an event is.",
      parameters: { type: "object", properties: { range: { type: "string", enum: ["today", "tomorrow", "day", "this week", "next week", "next", "find"] },
        day: { type: "string", description: "For range day: the day, as said or ISO 8601" }, query: { type: "string", description: "For range find: the event's name" } } } },
    { id: "timer", title: "Timers", risk: "change", description: "Start a countdown timer, or a sleep timer that stops the music.",
      parameters: { type: "object", properties: { seconds: { type: "integer", minimum: 1, description: "How long, in seconds" }, label: S,
        sleep: { type: "boolean", description: "A sleep timer: the music stops when it ends, nothing rings" } }, required: ["seconds"] } },
    { id: "timerStatus", title: "Time left on timers", risk: "read", description: "Tell how much time is left on the running timers.",
      parameters: { type: "object", properties: {} } },
    { id: "timerCancel", title: "Cancelling timers", risk: "change", description: "Cancel a running timer (by its label) or all of them.",
      parameters: { type: "object", properties: { label: S, all: B } } },
    { id: "stopwatch", title: "Stopwatch", risk: "change", description: "Start, stop, reset or check the stopwatch.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["start", "stop", "resume", "reset", "status"] } }, required: ["action"] } },
    { id: "alarm", title: "Alarms", risk: "change", description: "Set an alarm in the Clock app, once or repeating.",
      parameters: { type: "object", properties: { time: { type: "string", description: "When, as said: \"7:30 am\", \"tomorrow at 6\", or ISO 8601 local time" }, label: S,
        repeat: { type: "string", enum: ["once", "daily", "weekdays", "weekends"] } }, required: ["time"] } },
    { id: "alarmList", title: "Listing alarms", risk: "read", description: "Tell which alarms are set, or when the next one rings.",
      parameters: { type: "object", properties: { next: { type: "boolean", description: "Only the next alarm to ring, and how long until it does" } } } },
    { id: "alarmManage", title: "Turning off and deleting alarms", risk: "change", description: "Turn off or delete an alarm (by its time) or all alarms.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["off", "delete"] }, time: { type: "string", description: "The alarm's time, \"7am\"" }, all: B }, required: ["action"] } },
    { id: "reminder", title: "Reminders", risk: "change", description: "Add a task to Tasks, with a reminder when a time is given.",
      parameters: { type: "object", properties: { text: { type: "string", description: "What to remind about" }, due: { type: "string", description: "When, as said (\"at 5 pm\", \"in 20 minutes\", \"tomorrow\") or ISO 8601; omit for none" } }, required: ["text"] } },
    { id: "task", title: "Tasks and lists", risk: "change", description: "Add an item to Tasks, to a named list (\"shopping\") or the default one.",
      parameters: { type: "object", properties: { text: S, list: { type: "string", description: "The list's name; empty for the default" }, due: WHEN }, required: ["text"] } },
    { id: "note", title: "Memos", risk: "change", description: "Save a memo in Memos.", parameters: { type: "object", properties: { text: S }, required: ["text"] } },
    { id: "findNotes", title: "Finding memos", risk: "read", description: "Find memos by their words.", parameters: { type: "object", properties: { query: S } } },
    { id: "contactAdd", title: "Adding contacts", risk: "change", description: "Add a contact, or add a phone number or email address to one.",
      parameters: { type: "object", properties: { name: S, number: S, email: S, label: { type: "string", enum: ["", "mobile", "home", "work"] } }, required: ["name"] } },
    { id: "contactInfo", title: "Contact details", risk: "read", description: "Tell a contact's phone number, email, address or birthday.",
      parameters: { type: "object", properties: { who: S, what: { type: "string", enum: ["phone", "email", "address", "birthday"] }, label: S }, required: ["who"] } },
    { id: "toggle", title: "Wi-Fi, Bluetooth, airplane mode, flashlight, ringer, Do Not Disturb, Location Services, rotation lock, hotspot, VPN", risk: "change",
      description: "Turn a device setting on or off (rotation: the screen turning; rotationLock: the lock).",
      parameters: { type: "object", properties: { setting: { type: "string", enum: ["wifi", "bluetooth", "airplane", "flashlight", "ringer", "dnd", "location", "rotation", "rotationLock", "hotspot", "vpn"] }, state: { type: "string", enum: ["on", "off", "toggle"] } }, required: ["setting", "state"] } },
    { id: "media", title: "Music controls", risk: "change", description: "Pause, resume, or skip to the next or previous song in the player.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["pause", "play", "next", "prev", "status"] } }, required: ["action"] } },
    { id: "volume", title: "Volume", risk: "change", description: "Turn the volume up or down, set it (0-100), mute or unmute.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["up", "down", "set", "mute", "unmute", "status"] }, level: I }, required: ["action"] } },
    { id: "brightness", title: "Screen brightness", risk: "change", description: "Turn the screen brightness up or down, or set it (1-100).",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["up", "down", "set"] }, level: I }, required: ["action"] } },
    { id: "screenshot", title: "Screenshots", risk: "change", description: "Take a screenshot.", parameters: { type: "object", properties: {} } },
    { id: "lock", title: "Locking the screen", risk: "change", description: "Turn the screen off and lock the device.", parameters: { type: "object", properties: {} } },
    { id: "battery", title: "Battery", risk: "read", description: "Tell the battery level and whether it is charging.", parameters: { type: "object", properties: {} } },
    { id: "settings", title: "Settings pages", risk: "open", description: "Open a page of Settings.",
      parameters: { type: "object", properties: { page: { type: "string", enum: ["", "wifi", "bluetooth", "airplane", "phone", "hotspot", "vpn", "screen", "battery", "sounds", "datetime",
        "language", "textassist", "justtype", "clipboard", "assistant", "usb", "gamepads", "location", "emergency", "accessibility", "deviceinfo", "backup",
        "updates", "certificates", "devmode", "advanced"], description: "\"\" for the list of all" } } } },
    { id: "open", title: "Opening apps", risk: "open", description: "Open an app by its name.",
      parameters: { type: "object", properties: { name: { type: "string", description: "The app's name, e.g. Maps" } }, required: ["name"] } },
    { id: "navigate", title: "Directions", risk: "open", description: "Get directions to a place in Maps (\"the nearest coffee shop\", \"Starbucks\", an address).",
      parameters: { type: "object", properties: { destination: S, mode: { type: "string", enum: ["", "drive", "walk", "bike"] } }, required: ["destination"] } },
    { id: "distance", title: "Distances", risk: "read", description: "Tell how far away a place is.", parameters: { type: "object", properties: { place: S }, required: ["place"] } },
    { id: "photos", title: "Photos by day", risk: "open", description: "Show the photos taken on a day or in a week.",
      parameters: { type: "object", properties: { day: { type: "string", description: "\"yesterday\", \"last Friday\", \"last week\" or an ISO 8601 date" },
                                                  about: { type: "string", description: "What they are of, \"flowers\" (found by album or file name only)" } } } },
    { id: "play", title: "Music", risk: "open", description: "Play music: an artist, album or song (empty for everything).",
      parameters: { type: "object", properties: { query: S } } },
    { id: "weather", title: "Weather", risk: "read", description: "Tell the weather now, tomorrow or this week, here or in a named place, or whether it will rain.",
      parameters: { type: "object", properties: { place: { type: "string", description: "City; empty for here" }, day: { type: "string", enum: ["", "today", "tonight", "tomorrow", "this week", "this weekend"] },
        about: { type: "string", enum: ["", "rain", "snow", "sunny", "hot", "cold", "warm", "windy"] }, hour: { type: "integer", minimum: 0, maximum: 23, description: "An hour of that day, 0-23, for the weather then" } } } },
    { id: "convert", title: "Unit and currency conversions", risk: "read", description: "Convert units (length, weight, volume, temperature, speed, area, data, time) or currencies (ISO codes).",
      parameters: { type: "object", properties: { value: { type: "number" }, from: { type: "string", description: "Unit id (km, mi, kg, lb, l, cup, c, f, ...) or currency code (USD)" }, to: S }, required: ["value", "from", "to"] } },
    { id: "worldTime", title: "Time around the world", risk: "read", description: "Tell the time in a city.", parameters: { type: "object", properties: { place: S }, required: ["place"] } },
    { id: "calculate", title: "Arithmetic", risk: "read", description: "Work out a sum: + - * / ^ ( ) % sqrt.",
      parameters: { type: "object", properties: { expression: S }, required: ["expression"] } },
    { id: "time", title: "Time and date", risk: "read", description: "Tell the time or the date.",
      parameters: { type: "object", properties: { what: { type: "string", enum: ["time", "date"] } } } },
    { id: "search", title: "Web search", risk: "open", description: "Search the web in the browser.",
      parameters: { type: "object", properties: { query: S }, required: ["query"] } },
    { id: "callBack", title: "Calling back and redialling", risk: "call", description: "Call back the last person who called, or redial the last number called.",
      parameters: { type: "object", properties: { which: { type: "string", enum: ["back", "redial"] } }, required: ["which"] } },
    { id: "callLog", title: "Recent and missed calls", risk: "read", description: "Tell who called last, or the missed calls, or when someone last called.",
      parameters: { type: "object", properties: { missed: B, who: { type: "string", description: "Contact name: when they last called" } } } },
    { id: "voicemail", title: "Voicemail", risk: "call", description: "Tell whether there is new voicemail, or call voicemail.",
      parameters: { type: "object", properties: { action: { type: "string", enum: ["status", "call"] } }, required: ["action"] } },
    { id: "replyMessage", title: "Replying to messages", risk: "send", description: "Reply by text message to whoever sent the last message.",
      parameters: { type: "object", properties: { message: { type: "string", description: "The words to send; empty to write them in Messaging" } } } },
    { id: "eventMove", title: "Moving events", risk: "change", description: "Move a calendar event to another time or day; a repeating one's next day, or all of them (all: true).",
      parameters: { type: "object", properties: { query: { type: "string", maxLength: 60, description: "The event's name as it is on the calendar, in a few words, not the whole sentence" }, start: WHEN, all: B }, required: ["query", "start"] } },
    { id: "eventCancel", title: "Cancelling events", risk: "delete", description: "Delete an event from the calendar (read back first); a repeating one's day, or all of them (all: true).",
      parameters: { type: "object", properties: { query: { type: "string", maxLength: 60, description: "The event's name as it is on the calendar, in a few words, and its day or time if said; not the whole sentence" }, all: B }, required: ["query"] } },
    { id: "freeTime", title: "Free time", risk: "read", description: "Tell whether the user is free at a time, or when they are free on a day.",
      parameters: { type: "object", properties: { day: { type: "string", description: "The day, as said or ISO 8601" }, at: { type: "string", description: "A time that day, if asked" } } } },
    { id: "noteAppend", title: "Adding to memos", risk: "change", description: "Add words to the end of an existing memo.",
      parameters: { type: "object", properties: { query: { type: "string", maxLength: 40, description: "The memo's name: a few words of its title, not the whole sentence" }, text: S }, required: ["query", "text"] } },
    { id: "taskList", title: "Reading lists and tasks", risk: "read", description: "Tell what is on a list in Tasks (empty: the default list), or what is due on a day.",
      parameters: { type: "object", properties: { list: S, day: { type: "string", enum: ["", "today", "tomorrow", "this week"] } } } },
    { id: "taskDone", title: "Completing tasks", risk: "change", description: "Mark a task as done.",
      parameters: { type: "object", properties: { text: { type: "string", maxLength: 40, description: "The task's name as it is in Tasks, in a few words, not the whole sentence" } }, required: ["text"] } },
    { id: "nearby", title: "Places nearby", risk: "open", description: "Find places of a kind near the user, closest first (\"coffee\", \"pharmacy\"; just the kind, not the whole sentence).",
      parameters: { type: "object", properties: { query: S }, required: ["query"] } },
    { id: "website", title: "Opening websites", risk: "open", description: "Open a website in the browser.",
      parameters: { type: "object", properties: { url: S }, required: ["url"] } },
    { id: "storage", title: "Storage", risk: "read", description: "Tell how much storage is free.", parameters: { type: "object", properties: {} } },
    { id: "appStore", title: "Marketplace", risk: "open", description: "Find an app in the Marketplace, or show it there to install.",
      parameters: { type: "object", properties: { query: S, install: B }, required: ["query"] } },
    { id: "help", title: "Help and how-tos", risk: "read", description: "Say what the assistant can do, or how to do something in Phoenix (gestures, cards, Just Type).",
      parameters: { type: "object", properties: { topic: { type: "string", enum: ["", "back", "gestures", "switch", "close", "stacks", "launcher", "rearrange", "justtype",
        "notifications", "systemmenu", "unlock", "passcode", "location", "screenshot", "assistant"] } } } },
    { id: "findFiles", title: "Finding files", risk: "read", description: "Find files and folders on the device by their names.",
      parameters: { type: "object", properties: { query: { type: "string", description: "Words of the file's name" }, kind: { type: "string", enum: ["", "pdf"] } }, required: ["query"] } },
    { id: "readEmail", title: "Reading email", risk: "read", description: "Read the latest email, or the latest from someone, or the last few.",
      parameters: { type: "object", properties: { who: { type: "string", description: "Who it is from; empty for anyone" },
                                                  count: { type: "integer", minimum: 1, maximum: 10, description: "How many of the latest; 1 unless asked for more" } } } },
    { id: "emailReply", title: "Replying to email", risk: "send", description: "Reply to the latest email (from someone): sent after a read-back, or a reply opened to write.",
      parameters: { type: "object", properties: { who: S, body: { type: "string", description: "The words; empty to write them in Email" } } } },
    { id: "travelTime", title: "Travel time", risk: "read", description: "Tell how long it takes to drive, walk or cycle to a place from here (no live traffic).",
      parameters: { type: "object", properties: { place: S, mode: { type: "string", enum: ["drive", "walk", "bike"] }, traffic: B }, required: ["place"] } },
    { id: "copyText", title: "Copying", risk: "change", internal: true, description: "Put words on the clipboard.",
      parameters: { type: "object", properties: { text: S }, required: ["text"] } },
    { id: "locationAccess", title: "Location", risk: "change", internal: true, description: "Let the Assistant use the device's location, or not.",
      parameters: { type: "object", properties: { allow: B }, required: ["allow"] } },
    { id: "undo", title: "Undo", risk: "delete", internal: true, description: "Take back what the assistant just did.",
      parameters: { type: "object", properties: {} } },
    // Small talk the grammar answers ("hello", "thanks", "are you there?").
    { id: "chat", title: "Small talk", risk: "read", internal: true, description: "Answer a greeting, thanks or small talk.",
      parameters: { type: "object", properties: { kind: S } } },
    // "Is wifi on?": how a switch is, read from its service.
    { id: "settingStatus", title: "Checking switches", risk: "read", description: "Tell whether a device setting (Wi-Fi, Bluetooth, airplane mode, the flashlight, Location Services, rotation lock, Do Not Disturb) is on.",
      parameters: { type: "object", properties: { setting: { type: "string", enum: ["wifi", "bluetooth", "airplane", "flashlight", "ringer", "dnd", "location", "rotationLock"] } }, required: ["setting"] } },
    // "Did you add the number?": what was done, read back from the device (assistant.js checkDone).
    { id: "checkDone", title: "Checking what was done", risk: "read", internal: true, description: "Say whether the last thing asked for was done.",
      parameters: { type: "object", properties: { field: S } } }
];
// One thing about one item, and the item a conversation is about (lib/details.js).
var details = require("./details")({ D: D, lunaCall: lunaCall, dbFind: dbFind, findEvent: findEvent, matches: matches, words: words,
                                     whenShown: whenShown, cards: cards, findPerson: findPerson, personName: personName, emailOf: emailOf,
                                     addTask: addTask, scheduleAlarm: scheduleAlarm, nextRing: nextRing, listNamed: listNamed });
Array.prototype.push.apply(BUILT_IN, details.COMMANDS);
// What is connected through Synergy (lib/commands-synergy.js): its commands,
// and the account each of these may be given ("on Slack", "my work calendar").
var synergy = require("./commands-synergy")({ D: D, lunaCall: lunaCall, dbFind: dbFind, dbPut: dbPut, dbGet: dbGet, launch: launch, cards: cards,
                                             whenShown: whenShown, eventCard: eventCard, eventsIn: eventsIn, findEvent: findEvent, matches: matches, words: words,
                                             findPeople: findPeople, findPerson: findPerson, ambiguous: ambiguous, personName: personName, people: people,
                                             samePhone: samePhone, nameForPhone: nameForPhone, receivedEmails: receivedEmails, withConfirm: withConfirm,
                                             here: here, resolvePlace: resolvePlace, routeSummary: routeSummary, blockedReply: blockedReply,
                                             // Home and work, saved in Maps (lib/commands-places.js; everyday is made below).
                                             savedPlace: function (e, which) { return everyday.savedPlace(e, which); },
                                             prepareInner: function (c, a, e) { return prepareInner(c, a, e); }, runInner: function (c, a, e) { return runInner(c, a, e); } });
Array.prototype.push.apply(BUILT_IN, synergy.COMMANDS);
synergy.extend(BUILT_IN);
// Search your phone, by meaning (lib/commands-search.js; services/index).
var phoneSearch = require("./commands-search").create({ findPerson: findPerson, personName: personName, whenShown: whenShown, dbFind: dbFind, matches: matches,
    sameAddress: function (a, b) { return samePhone(a, b) || String(a || "").toLowerCase() === String(b || "").toLowerCase(); },
    runCommand: function (id, args, env) { return runInner(find(BUILT_IN, id), args, env); } });
Array.prototype.push.apply(BUILT_IN, phoneSearch.COMMANDS);
// How people ask for each, in other words (lib/examples.js): for a model choosing one.
(function (examples) {
    BUILT_IN.forEach(function (c) { if (examples[c.id] && !c.examples) c.examples = examples[c.id]; });
})(require("./examples"));

// Every command: the built-in ones, then the apps' (lib/grammar.js compileAppCommands).
function catalogue(appCommands) {
    var out = BUILT_IN.map(function (c) { return Object.assign({ builtIn: true }, c); });
    (appCommands || []).forEach(function (a) {
        out.push({
            id: "app:" + a.key, title: a.title, risk: a.risk, appId: a.appId, url: a.url, launchParam: a.launchParam,
            description: a.description || a.title,
            parameters: { type: "object", properties: { text: { type: "string" } } }
        });
    });
    return out;
}
function find(list, id) {
    for (var i = 0; i < list.length; ++i) if (list[i].id === id) return list[i];
    return null;
}
// A tool name models accept (letters, digits, _ and -; at most 64).
function toolName(id) {
    return String(id).replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}
function fromToolName(list, name) {
    for (var i = 0; i < list.length; ++i) if (toolName(list[i].id) === name || list[i].id === name) return list[i];
    return null;
}
function needsConfirm(cmd) { return cmd.risk === "send" || cmd.risk === "delete" || cmd.risk === "call"; }

// ---- Helpers ------------------------------------------------------------------------------------

function ok(r) { return r && r.returnValue !== false; }
// The Communicator's kill switch holds this on (the services refuse to
// undo airplane mode or the mute while it is set: HELD_BY_SWITCH).
function heldBySwitch(e) {
    return !!(e && e.reply && e.reply.errorCode === "HELD_BY_SWITCH");
}
function lunaCall(env, uri, params) {
    return env.luna.call(uri, params || {}).then(function (r) {
        if (!ok(r)) {
            var e = new Error((r && r.errorText) || ("failed: " + uri));
            e.reply = r;
            throw e;
        }
        return r || {};
    });
}
// An app a command opens opens behind the conversation (behind: the
// Assistant's card, or the shell's view, stays in front; "Open <app>"
// brings it forward), and Back there comes back to the Assistant
// (returnToCaller). Both Phoenix's (runtime/phoenix-runtime.js launch).
function launch(env, id, params) {
    return lunaCall(env, "luna://com.palm.applicationManager/launch", { id: id, params: params || {}, behind: true, returnToCaller: true });
}
function dbFind(env, kind, extra) {
    return lunaCall(env, DB + "find", { query: Object.assign({ from: kind, limit: 500 }, extra || {}) })
        .then(function (r) { return r.results || []; });
}
function dbPut(env, objects) {
    return lunaCall(env, DB + "put", { objects: objects }).then(function (r) { return (r.results || []).map(function (x) { return x.id; }); });
}
function pad(n) { return (n < 10 ? "0" : "") + n; }
// The activity manager's schedule format (UTC), as @phoenix/luna tasks writes it.
function activityDate(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + " " +
        pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()) + "Z";
}
function localDate(at) {
    return at.getFullYear() + "-" + pad(at.getMonth() + 1) + "-" + pad(at.getDate()) + " " + pad(at.getHours()) + ":" + pad(at.getMinutes()) + ":00";
}
function personName(p) {
    var n = [p.name && p.name.givenName, p.name && p.name.familyName].filter(Boolean).join(" ").trim();
    return n || p.nickname || (p.organization && p.organization.name) || "";
}
function words(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9À-￿@.]+/g, " ").trim(); }
// Every word of query starts a word of text ("wifi" also finds "Wi-Fi").
function matches(text, query) {
    var t = " " + words(text) + " ", squashed = String(text || "").toLowerCase().replace(/[^a-z0-9À-￿]+/g, "");
    return words(query).split(" ").filter(Boolean).every(function (w) {
        return t.indexOf(" " + w) >= 0 || (w.length >= 4 && squashed.indexOf(w.replace(/[^a-z0-9À-￿]+/g, "")) >= 0);
    });
}
// What was said may be a whole sentence where a name was wanted (the
// on-device model's "milk's bought" for the task Milk, "I'm not going to
// the dentist, take it off my calendar" for the event Dentist): the user
// means something that exists, so the items whose every word of their name
// is in what was said, the most specific (most such words) first.
// -> {hit} | {ambiguous: [names]} | {} (none). nameOf(item) -> its name.
var NAME_STOP = /^(?:a|an|the|my|our|your|to|of|for|with|and|on|in|at|it|is|i|me)$/;
function nameWords(s) {
    return words(s).split(" ").filter(function (w) { return w && !NAME_STOP.test(w); })
        .map(function (w) { return w.replace(/'s$/, "").replace(/(?:es|s)$/, "").slice(0, 6); }).filter(Boolean);
}
function namedIn(items, nameOf, said) {
    var heard = nameWords(said);
    var scored = items.map(function (x) {
        var n = nameWords(nameOf(x));
        return { x: x, n: n.length, all: n.length > 0 && n.every(function (w) { return heard.indexOf(w) >= 0; }) };
    }).filter(function (s) { return s.all; });
    if (!scored.length) return {};
    var best = Math.max.apply(null, scored.map(function (s) { return s.n; }));
    var top = scored.filter(function (s) { return s.n === best; });
    var names = top.map(function (s) { return nameOf(s.x); }).filter(function (n, i, a) { return a.indexOf(n) === i; });
    return names.length > 1 ? { ambiguous: names } : { hit: top[0].x };
}
function digitsOnly(s) { return String(s || "").replace(/\D/g, ""); }
// A number as people write it: (864) 252-6990 for ten digits, else as said.
function phoneShown(n) {
    var d = digitsOnly(n);
    if (d.length === 10 && !/^\+/.test(String(n).trim())) return "(" + d.slice(0, 3) + ") " + d.slice(3, 6) + "-" + d.slice(6);
    return String(n).trim();
}
function dbGet(env, id) {
    return lunaCall(env, DB + "get", { ids: [id] }).then(function (r) { var o = (r.results || [])[0]; return o && !o._del ? o : null; }, function () { return null; });
}
// A number or an address added to the contact there (its person and its
// contacts), beside what it has; what it already has is not added twice.
function addToContact(args, env) {
    var say = env.lang.say;
    return dbGet(env, args.personId).then(function (p) {
        if (!p) return { text: say.noSuchContact(args.name) };
        var name = personName(p) || args.name, change = {}, old = {}, added = [];
        if (args.number) {
            var phones = (p.phoneNumbers || []).slice();
            if (!phones.some(function (x) { return samePhone(x.value, args.number); })) {
                old.phoneNumbers = p.phoneNumbers || [];
                phones.push({ value: phoneShown(args.number), type: "type_" + (args.label || "mobile"), primary: !phones.length, normalizedValue: normalizedPhone(args.number), speedDial: "", favoriteData: {} });
                change.phoneNumbers = phones;
                added.push(phoneShown(args.number));
            }
        }
        if (args.email) {
            var mails = (p.emails || []).slice();
            if (!mails.some(function (x) { return String(x.value).toLowerCase() === String(args.email).toLowerCase(); })) {
                old.emails = p.emails || [];
                mails.push({ value: String(args.email), type: "type_home", primary: !mails.length, normalizedValue: String(args.email).toLowerCase(), favoriteData: {} });
                change.emails = mails;
                added.push(String(args.email));
            }
        }
        var person = { appId: CONTACTS_APP, params: { launchType: "showPerson", id: p._id }, title: "Contacts" };
        var has = (change.phoneNumbers || p.phoneNumbers || []).map(function (x) { return x.value; }).concat((change.emails || p.emails || []).map(function (x) { return x.value; }));
        if (!added.length) return { text: say.contactHasIt(name, has), open: person };
        var ids = [p._id].concat(p.contactIds || []);
        return lunaCall(env, DB + "merge", { objects: ids.map(function (id) { return Object.assign({ _id: id }, change); }) }).then(function () {
            return { text: say.contactUpdated(name, added, has), open: person, data: { personId: p._id },
                     undo: { kind: "merge", objects: ids.map(function (id) { return Object.assign({ _id: id }, old); }), what: say.undoWhat.edit(name + "'s card") } };
        });
    });
}
function samePhone(a, b) {
    var x = digitsOnly(a), y = digitsOnly(b);
    return x.length >= 7 && y.length >= 7 && x.slice(-7) === y.slice(-7);
}
function timeZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) { return "UTC"; }
}

// Contacts (com.palm.person:1), for names the grammar can split on and for
// numbers. Best match: the full name, then the first name, the nickname,
// the start of the name.
function people(env) {
    return lunaCall(env, DB + "find", { query: { from: "com.palm.person:1", limit: 500 } })
        .then(function (r) { return r.results || []; }, function () { return []; });
}
function contactNames(env) {
    return people(env).then(function (all) {
        var names = [];
        all.forEach(function (p) {
            var n = personName(p);
            if (n) names.push(n);
            if (p.name && p.name.givenName) names.push(p.name.givenName);
            if (p.nickname) names.push(p.nickname);
        });
        return names;
    });
}
// Everyone the words could mean, best first: [] none; one, or several
// that fit as well as each other (a first name two people share).
function findPeople(env, who) {
    var w = String(who || "").toLowerCase().trim().replace(/^my /, "");
    return people(env).then(function (all) {
        var tests = [
            function (p) { return personName(p).toLowerCase() === w; },
            function (p) { return p.nickname && p.nickname.toLowerCase() === w; },
            function (p) { return p.name && p.name.givenName && p.name.givenName.toLowerCase() === w; },
            function (p) { return w.length >= 2 && personName(p).toLowerCase().indexOf(w) === 0; }
        ];
        for (var i = 0; i < tests.length; ++i) {
            var hit = all.filter(tests[i]);
            if (hit.length) return hit.sort(function (a, b) { return (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0); });
        }
        return [];
    });
}
// Several fit equally and none is a favourite: the user is asked which.
function ambiguous(list) {
    return list.length > 1 && !list[0].favorite ? list.slice(0, 4).map(personName) : null;
}
function findPerson(env, who) {
    var w = String(who || "").toLowerCase().trim();
    return people(env).then(function (all) {
        var tests = [
            function (p) { return personName(p).toLowerCase() === w; },
            function (p) { return p.nickname && p.nickname.toLowerCase() === w; },
            function (p) { return p.name && p.name.givenName && p.name.givenName.toLowerCase() === w; },
            function (p) { return w.length >= 2 && personName(p).toLowerCase().indexOf(w) === 0; }
        ];
        for (var i = 0; i < tests.length; ++i) {
            var hit = all.filter(tests[i]);
            if (hit.length) return hit.sort(function (a, b) { return (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0); })[0];
        }
        return null;
    });
}
function numberOf(p, label) {
    var nums = (p && p.phoneNumbers) || [];
    if (!nums.length) return null;
    var want = label ? "type_" + label : "";
    var pick = (want && nums.filter(function (n) { return n.type === want; })[0])
        || nums.filter(function (n) { return n.type === "type_mobile"; })[0]
        || nums.filter(function (n) { return n.primary; })[0] || nums[0];
    return pick.value;
}
function emailOf(p) {
    var list = (p && p.emails) || [];
    var pick = list.filter(function (e) { return e.primary; })[0] || list[0];
    return pick ? pick.value : null;
}

// Chat messages on the messaging accounts (Jabber, Matrix, Slack, ...): lib/commands-synergy.js.
// Who a number or address belongs to, for messages and email.
// A person's phoneNumbers[].normalizedValue, as the contacts linker writes it.
function normalizedPhone(number) {
    var d = digitsOnly(number), rev = function (s) { return s.split("").reverse().join(""); };
    return d.length === 10 ? "-" + rev(d.slice(6)) + rev(d.slice(3, 6)) + "-" + rev(d.slice(0, 3)) + "--" : "-" + rev(d) + "---";
}
function nameForPhone(all, addr) {
    var p = all.filter(function (x) { return (x.phoneNumbers || []).some(function (n) { return samePhone(n.value, addr); }); })[0];
    return p ? personName(p) : "";
}

// ---- Arguments a model wrote, as the commands take them ---------------------------------------
// Times as said ("at 5 pm", "tomorrow at 7") or ISO 8601 become ms; numbers as numbers.
function fromModel(cmd, args, env) {
    var a = Object.assign({}, args || {});
    var now = env.now();
    function moment(v, prefer) {
        if (typeof v === "number") return v;
        var s = String(v || "").trim();
        if (!s) return null;
        if (/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(s)) {
            var d = /T/.test(s) ? Date.parse(s) : new Date(Number(s.slice(0, 4)), Number(s.slice(5, 7)) - 1, Number(s.slice(8, 10))).getTime();
            return isNaN(d) ? null : d;
        }
        var w = env.lang.when(s, now, { prefer: prefer });
        if (w === null) w = env.lang.when("at " + s, now, { prefer: prefer });
        return w;
    }
    if (cmd.id === "timer") {
        if (typeof a.seconds === "string") a.seconds = env.lang.duration(a.seconds) || Number(a.seconds);
        a.seconds = Math.round(Number(a.seconds));
    }
    if (cmd.id === "alarm") {
        a.time = moment(a.time, "alarm");
        if (a.repeat && ["daily", "weekdays", "weekends"].indexOf(a.repeat) < 0) a.repeat = "once";
    }
    if (cmd.id === "reminder" || cmd.id === "task") a.due = moment(a.due, "day");
    if (cmd.id === "event") {
        var s = String(a.start || "").trim(), info = s && !/^\d{4}-/.test(s) ? env.lang.extract(s, now) : null;
        if (info) {
            var r = env.lang.resolve(info, now, "day");
            a.start = r.start; a.allDay = r.allDay; if (r.end) a.end = r.end;
            if (r.repeat && !a.repeat) a.repeat = r.repeat;
        } else {
            a.start = moment(s, "day");
            if (/^\d{4}-\d{2}-\d{2}$/.test(s)) a.allDay = true;
        }
        if (a.all_day) a.allDay = true;
        if (typeof a.end === "string") a.end = moment(a.end, "day");
        if (!a.end && a.duration_minutes > 0 && a.start) a.end = a.start + a.duration_minutes * 60000;
        var REP = { daily: { freq: "DAILY" }, weekdays: { freq: "WEEKLY", days: [1, 2, 3, 4, 5] }, weekends: { freq: "WEEKLY", days: [0, 6] },
                    weekly: { freq: "WEEKLY" }, monthly: { freq: "MONTHLY" }, yearly: { freq: "YEARLY" } };
        if (typeof a.repeat === "string") a.repeat = REP[a.repeat] || null;
        if (!Array.isArray(a.invitees)) a.invitees = a.invitees ? [String(a.invitees)] : [];
        delete a.duration_minutes; delete a.all_day;
    }
    if (cmd.id === "agenda") {
        var today = D.startOfDay(now), w = D.weekRange(now), range = a.range || "today";
        if (range === "today") { a.range = "day"; a.from = today; a.to = D.addDays(today, 1); }
        else if (range === "tomorrow") { a.range = "day"; a.from = D.addDays(today, 1); a.to = D.addDays(today, 2); }
        else if (range === "day") { var dd = moment(a.day, "day"); a.from = D.startOfDay(dd === null ? now : dd); a.to = D.addDays(a.from, 1); }
        else if (range === "this week") { a.range = "week"; a.from = w.from; a.to = w.to; a.label = "this week"; }
        else if (range === "next week") { a.range = "week"; a.from = w.to; a.to = D.addDays(w.to, 7); a.label = "next week"; }
    }
    if (cmd.id === "alarmManage") {
        var c = a.time ? env.lang.clock(String(a.time).toLowerCase()) : null;
        a.hour = c ? c.hour : null; a.minute = c ? c.minute : null; a.meridiem = c ? c.meridiem || "" : "";
        a.all = !!a.all || !c;
    }
    if (cmd.id === "photos") {
        var said = String(a.day || "").trim();
        a.label = said;
        if (/^\d{4}-\d{2}-\d{2}$/.test(said)) { a.from = moment(said); a.to = D.addDays(a.from, 1); }
        else if (said) {
            var info2 = env.lang.extract(said, now);
            var ww = D.weekRange(now);
            if (info2.week) { a.from = info2.week === "last" ? D.addDays(ww.from, -7) : ww.from; a.to = D.addDays(a.from, 7); }
            else if (info2.day !== undefined) { a.from = info2.day > now ? D.addDays(info2.day, -7) : info2.day; a.to = D.addDays(a.from, 1); }
        }
    }
    if (cmd.id === "eventMove" && typeof a.start === "string") {
        var said2 = a.start.trim(), inf = /^\d{4}-/.test(said2) ? null : env.lang.extract(said2, now);
        if (inf) { var rr = env.lang.resolve(inf, now, "day"); a.start = rr.start; a.hasTime = !!rr.hasTime; a.hasDate = !!rr.hasDate; }
        else { a.start = moment(said2, "day"); a.hasTime = /T\d/.test(said2); a.hasDate = true; }
    }
    if (cmd.id === "freeTime") {
        var dd2 = a.day ? moment(a.day, "day") : now;
        a.day = D.startOfDay(dd2 === null ? now : dd2);
        a.at = a.at ? moment(D.startOfDay(a.day) === D.startOfDay(now) ? a.at : String(a.at), "day") : null;
        a.label = "";
    }
    if (cmd.id === "convert") { a.from = String(a.from || ""); a.to = String(a.to || ""); a.currency = /^[A-Z]{3}$/.test(a.from) && /^[A-Z]{3}$/.test(a.to); }
    return a;
}

// ---- Prepare: resolve, decide whether to ask ----------------------------------------------------

// "it" first (the item the conversation is about: lib/details.js), then
// the account said (lib/commands-synergy.js).
function prepare(cmd, args, env) {
    return details.prepare(cmd, Object.assign({}, args || {}), env).then(function (a) { return synergy.prepare(cmd, a, env); })
        .then(function (p) { return p.pass ? prepareInner(cmd, p.pass, env) : p; });
}
function prepareInner(cmd, args, env) {
    var say = env.lang.say;
    args = Object.assign({}, args || {});
    function reply(text) { return Promise.resolve({ args: args, reply: text }); }
    var own = everyday.prepare(cmd, args, env);
    if (own) return own;
    // An emergency number ("call 911", "call the police"): never refused
    // and never held for a yes; placed after a short countdown the user can
    // cancel (countdown, lib/emergency.js), as Siri and Google Assistant do.
    // The review's "call 911" asked "Call 911?" like any number.
    if (cmd.id === "call" && (args.emergency || emergency.isEmergency(args.number || args.who, env.country))) {
        var sos = args.emergency && !args.number ? emergency.primary(env.country) : String(args.number || args.who).replace(/[^\d+]/g, "");
        args = Object.assign({}, args, { number: sos, name: "", emergency: true });
        delete args.who;
        return Promise.resolve({ args: args, confirm: say.emergencyCall(sos, emergency.COUNTDOWN_S), countdown: emergency.COUNTDOWN_S });
    }
    if (cmd.id === "call" || cmd.id === "text") {
        var who = String(args.who || "").trim();
        var raw = args.number || (/^[+\d][\d\s().-]{2,}$/.test(who) ? who : "");
        if (raw) {
            args.number = String(raw).replace(/[^\d+]/g, "");
            args.name = who && !/^[+\d]/.test(who) ? who : "";
            return Promise.resolve(withConfirm(cmd, args, env));
        }
        if (!who) return reply(say.noSuchContact("that person"));
        return findPeople(env, who).then(function (list) {
            var p = list[0], several = ambiguous(list);
            if (!p) return { args: args, reply: say.noSuchContact(who) };
            if (several) return { args: args, reply: say.whichPerson(several), awaiting: { command: cmd.id, args: args, field: "who", options: several } };
            var number = numberOf(p, args.label);
            // No number to text, but an address on a messaging account the user has: that.
            if (!number && cmd.id === "text") return synergy.chatTarget(env, cmd, args, p, false);
            if (!number) return { args: args, reply: say.noNumber(personName(p) || who) };
            args.name = personName(p) || who;
            args.number = number;
            args.personId = p._id;
            // "text sam": what to say, asked (the next words are it).
            if (cmd.id === "text" && !String(args.message || "").trim() && !args.compose)
                return { args: args, reply: say.whatToSay(args.name), awaiting: { command: "text", args: args, field: "message" } };
            return withConfirm(cmd, args, env);
        });
    }
    if (cmd.id === "email") {
        var to = String(args.who || "").trim();
        // A draft to nobody yet ("write an email announcing the new version"):
        // Email's new message with the words, the recipient left to the user.
        if (!to && (args.draft || args.subject || args.body)) return Promise.resolve({ args: Object.assign(args, { addr: "", name: "" }) });
        if (!to) return reply(say.noSuchContact("that person"));
        var direct = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(to) ? Promise.resolve({ name: "", addr: to })
            : findPeople(env, to).then(function (list) {
                var p = list[0], several = ambiguous(list);
                if (several) return { which: several };
                if (!p) return { error: say.noSuchContact(to) };
                var addr = emailOf(p);
                return addr ? { name: personName(p), addr: addr } : { error: say.noEmail(personName(p) || to) };
            });
        return direct.then(function (r) {
            if (r.which) return { args: args, reply: say.whichPerson(r.which), awaiting: { command: "email", args: args, field: "who", options: r.which } };
            if (r.error) return { args: args, reply: r.error };
            args.name = r.name; args.addr = r.addr;
            return withConfirm(cmd, args, env);
        });
    }
    if (cmd.id === "open") {
        var name = String(args.name || args.title || "").toLowerCase().trim();
        if (args.appId) return Promise.resolve({ args: args });
        return env.apps().then(function (apps) {
            var hit = apps.filter(function (a) { return String(a.title).toLowerCase() === name; })[0]
                || apps.filter(function (a) { return name.length >= 3 && String(a.title).toLowerCase().indexOf(name) === 0; })[0];
            if (!hit) return { args: args, reply: say.failed("there is no app called " + (args.name || "that")) };
            args.appId = hit.id;
            args.title = hit.title;
            return { args: args };
        });
    }
    // "Search the web" with nothing to search for: asked, and the next words are it.
    if (cmd.id === "search" && !String(args.query || "").trim())
        return Promise.resolve({ args: args, reply: say.searchWhat(), awaiting: { command: "search", args: args, field: "query" } });
    if (cmd.id === "timer" && !(args.seconds > 0)) return reply(say.failed("how long?"));
    if (cmd.id === "alarm" && !(args.time > env.now())) return reply(say.failed("that time has passed"));
    if (cmd.id === "reminder" && !String(args.text || "").trim()) return reply(say.failed("remind you of what?"));
    // A reminder for a place ("when I get home"): there is no reminder by
    // place on the device yet, so a time is asked for (the next words are
    // it), never a plain task with the place left out (the review's "remind
    // me to buy milk when I get home", 11 October 2026).
    if (cmd.id === "reminder" && args.place && !args.due) {
        var timed = Object.assign({}, args);
        delete timed.place;
        delete timed.leaving;
        return Promise.resolve({ args: args, reply: say.placeReminder(args.text, args.place, !!args.leaving),
                                 awaiting: { command: "reminder", args: timed, field: "due" } });
    }
    if (cmd.id === "task" && !String(args.text || "").trim()) return reply(say.failed("add what?"));
    if (cmd.id === "note" && !String(args.text || "").trim()) {
        if (args.topic) return Promise.resolve({ args: args, reply: say.memoWhat(args.topic), awaiting: { command: "note", args: args, field: "text" } });
        return reply(say.failed("what should the memo say?"));
    }
    if (cmd.id === "event") {
        if (!args.title) args.title = "New event";
        if (!(args.start > 0)) return Promise.resolve({ args: args, reply: args.day ? say.eventWhatTime(args.title) : say.eventWhen(), awaiting: { command: "event", args: args } });
        return Promise.resolve({ args: args });
    }
    if (cmd.id === "contactAdd") {
        if (!String(args.name || "").trim() && !args.personId) return reply(say.contactNeedsMore());
        // The one already there by that name (or the one in focus, personId)
        // gets the number or address: never a second card (the owner's
        // "add 8642526990 to Megan E Weaver's contact" made three).
        var same = args.personId ? dbGet(env, args.personId).then(function (p) { return p ? [p] : []; })
            : people(env).then(function (all) {
                var n = String(args.name).toLowerCase().replace(/\s+/g, " ").trim();
                return all.filter(function (p) { return !p._del && personName(p).toLowerCase().replace(/\s+/g, " ") === n; });
            });
        return same.then(function (hit) {
            if (hit.length) { args.personId = hit[0]._id; args.name = personName(hit[0]) || args.name; args.update = true; }
            if (args.update && !(args.number || args.email)) return { args: args, reply: say.contactExists(args.name) };
            return { args: args };
        });
    }
    if (cmd.id === "alarmManage") {
        return dbFind(env, "com.palm.clock.alarm:1").then(function (all) {
            var hit = all.filter(function (a) {
                if (args.hour === null || args.hour === undefined) return args.action === "delete" || a.enabled;
                var h = Number(a.hour), want = Number(args.hour);
                var hourOk = args.meridiem === "am" ? h === want % 12 : args.meridiem === "pm" ? h === want % 12 + 12 : args.meridiem === "24" ? h === want : h % 12 === want % 12;
                return hourOk && Number(a.minute) === Number(args.minute || 0);
            });
            if (!hit.length) {
                if (args.hour === null || args.hour === undefined) return { args: args, reply: say.alarmsNone() };
                return { args: args, reply: say.alarmNoMatch(say.clockTime(args.hour, args.minute || 0, args.meridiem)) };
            }
            args.ids = hit.map(function (a) { return a._id; });
            args.keys = hit.map(function (a) { return a.key; });
            args.items = hit.map(function (a) { return (a.niceTime || say.clockTime(a.hour, a.minute, "24")) + (a.occurs && a.occurs !== "once" ? " " + env.lang.repeatText(a.occurs) : ""); });
            if (args.action === "delete") return { args: args, confirm: say.confirmAlarmDelete(args.items) };
            return { args: args };
        });
    }
    if (cmd.id === "callBack") {
        return phoneCalls(env).then(function (calls) {
            var c = calls.filter(function (x) { return args.which === "redial" ? x.type === "outgoing" : x.type !== "outgoing"; })[0];
            var party = c && (args.which === "redial" ? (c.to || [])[0] : c.from);
            if (!party || !party.addr) return { args: args, reply: say.noCalls(args.which === "redial" ? "outgoing" : "incoming") };
            return people(env).then(function (all) {
                args.number = String(party.addr).replace(/[^\d+]/g, "");
                args.name = party.name || nameForPhone(all, party.addr);
                return { args: args, confirm: say.confirmCall(args.name, args.number) };
            });
        });
    }
    if (cmd.id === "voicemail") {
        return lunaCall(env, TELEPHONY + "voicemailQuery", {}).then(function (r) {
            args.number = r.number || "";
            args.count = Number(r.count) || 0;
            args.waiting = !!r.waiting;
            if (args.action !== "call") return { args: args };
            if (!args.number) return { args: args, reply: say.noVoicemailNumber() };
            return { args: args, confirm: say.confirmCall("voicemail", args.number) };
        }, function () { return { args: args, reply: say.noVoicemailNumber() }; });
    }
    if (cmd.id === "replyMessage") {
        return lastReceived(env).then(function (last) {
            if (!last || !last.from || !last.from.addr) return { args: args, reply: say.nothingToReply() };
            return people(env).then(function (all) {
                args.number = String(last.from.addr);
                args.name = last.from.name || nameForPhone(all, last.from.addr);
                // Reply, its button (or a yes to it, spoken): what to say,
                // asked here (the next words are it), the conversation in front.
                if (!String(args.message || "").trim() && args.ask)
                    return { args: args, reply: say.whatToSay(args.name || args.number), awaiting: { command: "replyMessage", args: args, field: "message" } };
                if (!String(args.message || "").trim()) return { args: args };
                return { args: args, confirm: say.confirmText(args.name || args.number, args.message) };
            });
        });
    }
    if (cmd.id === "readEmail" && Number(args.count) > 1) {
        return receivedEmails(env, args.who).then(function (list) {
            if (!list.length) return { args: args, reply: args.who ? say.noEmailFrom(args.who) : say.noEmails() };
            args.list = list.slice(0, Math.min(10, Number(args.count)));
            return { args: args };
        });
    }
    if (cmd.id === "emailReply" || cmd.id === "readEmail") {
        return latestEmail(env, args.who).then(function (e) {
            if (!e) return { args: args, reply: args.who ? say.noEmailFrom(args.who) : say.noEmails() };
            args.emailId = e._id; args.from = e.from || {}; args.subject = e.subject || ""; args.summary = e.summary || textOf(e);
            args.at = e.timestamp || 0;
            if (cmd.id === "readEmail") return { args: args };
            args.addr = args.from.addr; args.name = args.from.name || "";
            args.subject = /^re:/i.test(args.subject) ? args.subject : "Re: " + args.subject;
            // Reply, its button: what to say, asked here (as replyMessage).
            if (!String(args.body || "").trim() && args.ask)
                return { args: args, reply: say.whatToSay(args.name || args.addr), awaiting: { command: "emailReply", args: args, field: "body" } };
            if (!String(args.body || "").trim()) return { args: args };
            return { args: args, confirm: say.confirmEmail(args.name || args.addr, args.subject, args.body) };
        });
    }
    if (cmd.id === "eventMove" || cmd.id === "eventCancel") {
        return findEvent(env, args.query).then(function (hit) {
            if (!hit) return { args: args, reply: say.noSuchEvent(env.lang.eventWords ? env.lang.eventWords(String(args.query)) || args.query : args.query) };
            if (hit.ambiguous) return { args: args, reply: say.whichOne(hit.ambiguous) };
            var ev = hit.event, repeats = !!(ev.rrule && ev.rrule.freq);
            args.id = ev._id; args.title = hit.title; args.old = { dtstart: Number(ev.dtstart), dtend: Number(ev.dtend), allDay: !!ev.allDay };
            // A repeating event: the day found (as the Calendar app's "this
            // event only": an exception date on it, and for a move a child
            // event), or every one when "all" was said.
            args.scope = !repeats ? "event" : args.all ? "series" : "occurrence";
            args.at = hit.start;
            args.exdates = ev.exdates || [];
            var len = Number(ev.dtend) - Number(ev.dtstart);
            if (cmd.id === "eventCancel") {
                args.record = ev;
                return { args: args, confirm: args.scope === "series" ? say.confirmSeriesCancel(hit.title)
                                                                     : say.confirmEventCancel(hit.title, hit.start, !!ev.allDay, env.now()) };
            }
            if (!(args.start > 0)) return { args: args, reply: say.eventWhen() };
            var base = args.scope === "occurrence" ? hit.start : Number(ev.dtstart), start = args.start;
            if (args.scope === "series") {
                // Every one: their time changes, not their days.
                if (!args.hasTime || args.hasDate) return { args: args, reply: say.seriesTimeOnly(hit.title) };
                var ts = new Date(args.start);
                start = D.at(D.startOfDay(Number(ev.dtstart)), ts.getHours(), ts.getMinutes());
            }
            // Only a time said: the same day; only a day: the same time.
            else if (args.hasTime && !args.hasDate) { var t = new Date(args.start); start = D.at(D.startOfDay(base), t.getHours(), t.getMinutes()); }
            else if (!args.hasTime && !ev.allDay) { var o = new Date(base); start = D.at(D.startOfDay(args.start), o.getHours(), o.getMinutes()); }
            args.newStart = start; args.newEnd = start + len;
            if (args.scope !== "event") args.record = ev;
            return { args: args };
        });
    }
    if (cmd.id === "noteAppend") {
        return dbFind(env, "com.palm.note:1").then(function (memos) {
            var q = String(args.query || "").trim();
            // The words Memos shows (lib/memotext.js): "Fish & chips", not "Fish &amp; chips".
            var titleOf = function (n) { return memoText.plain(n.title || n.text || "").split("\n")[0]; };
            var textOf = function (n) { return memoText.plain(n.text); };
            var hit = memos.filter(function (n) { return q && matches(memoText.plain(n.title || n.text), q); })[0] || memos.filter(function (n) { return q && matches(textOf(n), q); })[0];
            if (!hit && q) {
                var named = namedIn(memos.filter(function (n) { return !n._del; }), titleOf, q);
                if (named.ambiguous) return { args: args, reply: say.whichOne(named.ambiguous) };
                hit = named.hit;
            }
            if (!hit) return { args: args, reply: say.noMemo(q) };
            if (!String(args.text || "").trim()) return { args: args, reply: say.failed("add what?") };
            // oldText: the text as stored (what undo puts back); title: as shown.
            args.id = hit._id; args.oldText = hit.text || ""; args.title = textOf(hit).split("\n")[0];
            return { args: args };
        });
    }
    if (cmd.id === "taskDone") {
        return dbFind(env, "com.palm.task:1").then(function (tasks) {
            var q = String(args.text || "").trim();
            var open = tasks.filter(function (x) { return !x.completed && !x._del; });
            var hit = open.filter(function (x) { return words(x.summary) === words(q); })[0] || open.filter(function (x) { return matches(x.summary, q); })[0];
            if (!hit && q) {
                var named = namedIn(open, function (x) { return x.summary; }, q);
                if (named.ambiguous) return { args: args, reply: say.whichOne(named.ambiguous) };
                hit = named.hit;
            }
            if (!hit) return { args: args, reply: say.noTask(q) };
            args.id = hit._id; args.summary = hit.summary;
            return { args: args };
        });
    }
    if (cmd.id === "undo") {
        if (!args.undo) return reply(say.nothingToUndo());
        return Promise.resolve({ args: args, confirm: say.confirmUndo(args.undo.what) });
    }
    return Promise.resolve(withConfirm(cmd, args, env));
}
function withConfirm(cmd, args, env) {
    var say = env.lang.say;
    if (!needsConfirm(cmd)) return { args: args };
    if (cmd.id === "call") return { args: args, confirm: say.confirmCall(args.name, args.number) };
    if (cmd.id === "text") {
        if (!String(args.message || "").trim()) return { args: args };   // compose: nothing is sent
        if (args.chat) return { args: args, confirm: say.confirmChat(args.name || args.chat.addr, args.message, args.chat.label) };
        return { args: args, confirm: say.confirmText(args.name || args.number, args.message) };
    }
    if (cmd.id === "email") {
        if (!String(args.body || "").trim()) return { args: args };   // compose: nothing is sent
        return { args: args, confirm: say.confirmEmail(args.name || args.addr, args.subject, args.body) };
    }
    return { args: args, confirm: cmd.title + (args.text ? ": \"" + args.text + "\"" : "") + "?" };
}

// ---- Run -----------------------------------------------------------------------------------------

function ringer(env, on) {
    if (!on) {
        return lunaCall(env, AUDIO + "getInputVolume", { streamType: "pringtones" }).then(function (r) {
            if (r.volume > 0) env.storage.set("assistant:ringerVolume", r.volume);
            return lunaCall(env, AUDIO + "setInputVolume", { streamType: "pringtones", volume: 0 });
        });
    }
    var v = env.storage.get("assistant:ringerVolume") || 70;
    return lunaCall(env, AUDIO + "setInputVolume", { streamType: "pringtones", volume: v });
}
var TOGGLE_RUN = {
    wifi: function (env, on) { return lunaCall(env, "luna://com.webos.service.wifi/setstate", { state: on ? "enabled" : "disabled" }); },
    bluetooth: function (env, on) { return lunaCall(env, "luna://com.webos.service.bluetooth2/adapter/setState", { powered: on }); },
    airplane: function (env, on) { return lunaCall(env, "luna://com.webos.service.connectionmanager/setstate", { offlineMode: on ? "enabled" : "disabled" }); },
    flashlight: function (env, on) { return lunaCall(env, "luna://org.webosports.service.torch/set", { on: on }); },
    // Location Services: both handlers, as Settings > Location Services' switch.
    location: function (env, on) {
        return lunaCall(env, LOCATION + "setState", { Handler: "gps", state: on })
            .then(function () { return lunaCall(env, LOCATION + "setState", { Handler: "network", state: on }); });
    },
    // The rotation lock (Settings > Screen & Lock, the system menu's):
    // "rotation" on is the screen turning, the lock off.
    rotationLock: function (env, on) { return lunaCall(env, SYSTEM_SERVICE + "setPreferences", { rotationLock: on }); },
    rotation: function (env, on) { return lunaCall(env, SYSTEM_SERVICE + "setPreferences", { rotationLock: !on }); },
    // The Wi-Fi hotspot (org.webosphoenix.tethering setWifi, as Settings >
    // Hotspot & Tethering); VPN: the first profile, or all down
    // (com.webos.service.vpn, LuneOS's adapter: Settings > VPN).
    hotspot: function (env, on) { return lunaCall(env, "luna://org.webosphoenix.tethering/setWifi", { enabled: on }); },
    vpn: function (env, on) {
        if (!on) return lunaCall(env, VPN + "disconnect", {});
        return lunaCall(env, VPN + "getProfileList", {}).then(function (r) {
            var p = (r.vpnProfiles || [])[0];
            if (!p) throw Object.assign(new Error("no VPN"), { said: env.lang.say.noVpn() });
            var name = p.vpnProfileName || p.name;
            return env.luna.call(VPN + "connect", { vpnProfileName: name }).then(function (c) {
                if (c && c.returnValue === false) throw Object.assign(new Error(c.errorText || "VPN"), { said: c.errorCode === -7 ? env.lang.say.vpnSignIn(name) : env.lang.say.failed(c.errorText || "") });
                return { profile: name };
            });
        });
    },
    ringer: ringer,
    dnd: function (env, on) { return ringer(env, !on); }
};
var TOGGLE_STATE = {
    wifi: function (env) { return lunaCall(env, "luna://com.webos.service.wifi/getstatus", {}).then(function (r) { return r.status !== "serviceDisabled" && r.wifiState !== "disabled"; }); },
    bluetooth: function (env) { return lunaCall(env, "luna://com.webos.service.bluetooth2/adapter/getStatus", {}).then(function (r) { return !!(r.adapters && r.adapters[0] && r.adapters[0].powered); }); },
    airplane: function (env) { return lunaCall(env, "luna://com.webos.service.connectionmanager/getstatus", {}).then(function (r) { return r.offlineMode === "enabled"; }); },
    flashlight: function (env) { return lunaCall(env, "luna://org.webosports.service.torch/getStatus", {}).then(function (r) { return !!r.on; }); },
    ringer: function (env) { return lunaCall(env, AUDIO + "getInputVolume", { streamType: "pringtones" }).then(function (r) { return r.volume > 0; }); },
    hotspot: function (env) { return lunaCall(env, "luna://org.webosphoenix.tethering/getStatus", {}).then(function (r) { return !!(r.wifi && r.wifi.enabled); }); },
    vpn: function (env) { return lunaCall(env, VPN + "getStatus", {}).then(function (r) { return !!(r.activeProfiles && r.activeProfiles.length); }); },
    location: function (env) {
        return lunaCall(env, LOCATION + "getAllLocationHandlers", {}).then(function (r) { return (r.handlers || []).some(function (h) { return h.state; }); });
    },
    rotationLock: function (env) {
        return lunaCall(env, SYSTEM_SERVICE + "getPreferences", { keys: ["rotationLock"] }).then(function (r) { return !!r.rotationLock; });
    },
    rotation: function (env) { return TOGGLE_STATE.rotationLock(env).then(function (l) { return !l; }); },
    dnd: function (env) { return TOGGLE_STATE.ringer(env).then(function (on) { return !on; }); }
};

var WMO = { 0: "clear", 1: "mostly clear", 2: "partly cloudy", 3: "cloudy", 45: "foggy", 48: "freezing fog",
    51: "light drizzle", 53: "drizzle", 55: "heavy drizzle", 56: "freezing drizzle", 57: "freezing drizzle",
    61: "light rain", 63: "raining", 65: "heavy rain", 66: "freezing rain", 67: "freezing rain",
    71: "light snow", 73: "snowing", 75: "heavy snow", 77: "snow grains", 80: "rain showers", 81: "rain showers",
    82: "heavy showers", 85: "snow showers", 86: "snow showers", 95: "thunderstorms", 96: "thunderstorms with hail", 99: "thunderstorms with hail" };

function getJson(env, url) {
    return env.request({ method: "GET", url: url, headers: { Accept: "application/json" } }).then(function (r) {
        if (r.status !== 200) throw new Error("HTTP " + r.status);
        return JSON.parse(r.body);
    });
}
function geocode(env, place) {
    return getJson(env, "https://geocoding-api.open-meteo.com/v1/search?count=1&language=" + env.lang.id + "&name=" + encodeURIComponent(place))
        .then(function (g) {
            var p = g.results && g.results[0];
            if (!p) throw Object.assign(new Error("no place"), { said: env.lang.say.noPlace(place) });
            return { lat: p.latitude, lon: p.longitude, name: p.name, timezone: p.timezone };
        });
}
// Where the device is. OSE's com.webos.service.location has no
// getCurrentPosition (that was the legacy com.palm.location's): one fix
// is getLocationUpdates without subscribe (@phoenix/luna location.ts,
// https://www.webosose.org/docs/reference/ls2-api/com-webos-service-location/).
// Asking the OSE name for getCurrentPosition was the owner's "it doesn't
// have my location" (9 October 2026): the simulator answered returnValue
// true without a position, a device "Unknown method".
//
// Phoenix's per-app permission (org.webosphoenix.service.location, the one
// Settings > Location Services lists and Settings > Assistant's Location
// row sets) is asked first: not answered yet, the Assistant asks in the
// conversation (Allow, Don't Allow) rather than leaving the request
// waiting on the system UI's alert; denied or Location Services off, it
// says so, with the switch and the setting as buttons. A device without
// that service: the location service's own errorCodes (5 off, 6 denied).
// purpose: "weather" or "distance" (how it says why). Rejects with
// {said, actions}: the actions' "then" is filled in by the caller.
var LOCATION = "luna://com.webos.service.location/";
var LOCATION_PERMISSIONS = "luna://org.webosphoenix.service.location/";
function locationBlocked(env, why, purpose) {
    var say = env.lang.say, actions = [];
    var settings = { label: say.locationSettings(), open: { appId: SETTINGS_APP, params: { page: "location" }, title: "Location Services" } };
    // ("Is it OK if I use it?": a spoken or typed yes is Allow, no Don't Allow: assistant.js answerChoice.)
    if (why === "ask") actions = [{ label: say.allow(), answer: "yes", run: { command: "locationAccess", args: { allow: true } } },
                                  { label: say.dontAllow(), answer: "no", run: { command: "locationAccess", args: { allow: false } } }];
    else if (why === "denied") actions = [{ label: say.allowLocation(), answer: "yes", run: { command: "locationAccess", args: { allow: true } } }, settings];
    else if (why === "off") actions = [{ label: say.turnOnLocation(), answer: "yes", run: { command: "toggle", args: { setting: "location", state: "on" } } }, settings];
    // No fix yet: the setting at least, never a dead end (the owner's first
    // "I don't know where you are" had no button at all).
    else actions = [settings];
    return Object.assign(new Error("location " + why), { said: say.location(why, purpose), actions: actions, location: why });
}
function here(env, purpose) {
    var call = function (uri, p) { return Promise.resolve(env.luna.call(uri, p)).catch(function () { return null; }); };
    return call(LOCATION_PERMISSIONS + "getPermissions", {}).then(function (r) {
        if (r && r.returnValue !== false && Array.isArray(r.permissions)) {
            var mine = r.permissions.filter(function (p) { return p.appId === ASSISTANT_APP; })[0];
            if (!mine) throw locationBlocked(env, "ask", purpose);
            if (!mine.allowed) throw locationBlocked(env, "denied", purpose);
        }
        return call(LOCATION + "getAllLocationHandlers", {});
    }).then(function (h) {
        var list = h && h.returnValue !== false && h.handlers;
        if (Array.isArray(list) && list.length && !list.some(function (x) { return x.state; })) throw locationBlocked(env, "off", purpose);
        return call(LOCATION + "getLocationUpdates", {});
    }).then(function (r) {
        if (r && r.errorCode === 5) throw locationBlocked(env, "off", purpose);
        if (r && r.errorCode === 6) throw locationBlocked(env, "denied", purpose);
        if (!r || r.returnValue === false || typeof r.latitude !== "number") throw locationBlocked(env, "unavailable", purpose);
        return { lat: r.latitude, lon: r.longitude, name: "" };
    });
}
// A reply for a request that needed the location and could not have it:
// what to do, and the request again once it is done (then).
function blockedReply(e, then) {
    return { text: e.said, failed: e.location !== "ask", actions: (e.actions || []).map(function (a) {
        return a.run && !(a.run.command === "locationAccess" && !a.run.args.allow) ? Object.assign({}, a, { run: Object.assign({}, a.run, { then: then }) }) : a;
    }) };
}

// The weather: now, today, tonight, tomorrow, or the days ahead ("this
// week", "this weekend"); and "will it rain?" by the chance of rain (or
// snow) Open-Meteo gives for the day.
function weather(args, env) {
    var say = env.lang.say;
    var imperial = env.units === "imperial";
    var week = args.day === "this week" || args.day === "this weekend";
    // A day of the week ("the weather on Saturday"): its forecast, up to a week ahead.
    var wd = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(String(args.day || "").replace(/^(?:on|this|next) /, ""));
    var ahead = wd >= 0 ? (wd - new Date(env.now()).getDay() + 7) % 7 : args.day === "tomorrow" ? 1 : 0;
    var where = args.place ? geocode(env, args.place) : here(env, "weather");
    return where.then(function (pl) {
        var url = "https://api.open-meteo.com/v1/forecast?latitude=" + pl.lat + "&longitude=" + pl.lon +
            "&current=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max" +
            (typeof args.hour === "number" ? "&hourly=temperature_2m,weather_code,precipitation_probability" : "") +
            "&forecast_days=" + (week ? 7 : Math.max(2, ahead + 1)) + "&timezone=auto" + (imperial ? "&temperature_unit=fahrenheit" : "");
        return getJson(env, url).then(function (f) {
            var unit = imperial ? "F" : "C";
            var i = ahead, daily = f.daily || {};
            if (wd >= 0 && (!daily.temperature_2m_max || daily.temperature_2m_max[i] === undefined)) throw new Error("no forecast for " + args.day);
            var open = { appId: "org.webosphoenix.weather", params: {}, title: "Weather" };
            if (week) {
                var now = env.now(), days = (daily.time || (daily.temperature_2m_max || []).map(function (x, k) { return D.addDays(D.startOfDay(now), k); }))
                    .map(function (d, k) {
                        var at = typeof d === "string" ? new Date(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))).getTime() : d;
                        return { at: at, hi: (daily.temperature_2m_max || [])[k], lo: (daily.temperature_2m_min || [])[k],
                                 rain: (daily.precipitation_probability_max || [])[k], desc: WMO[(daily.weather_code || [])[k]] || "" };
                    });
                if (args.day === "this weekend") days = days.filter(function (d) { var w = new Date(d.at).getDay(); return w === 0 || w === 6; });
                return { text: say.weatherDays(pl.name, days, unit, args.day, now), open: open };
            }
            if (typeof args.hour === "number" && f.hourly) {
                // That hour of the day (Open-Meteo's hourly, local times "2026-10-07T17:00").
                var day0 = new Date(env.now()), want = new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + i, args.hour);
                var key = want.getFullYear() + "-" + pad(want.getMonth() + 1) + "-" + pad(want.getDate()) + "T" + pad(args.hour) + ":00";
                var k = (f.hourly.time || []).indexOf(key);
                if (k >= 0)
                    return { text: say.weatherAt(pl.name, want.getTime(), f.hourly.temperature_2m[k], unit, WMO[f.hourly.weather_code[k]] || "",
                                                 (f.hourly.precipitation_probability || [])[k], args.about, env.now()), open: open };
            }
            var hi = daily.temperature_2m_max ? daily.temperature_2m_max[i] : null, lo = daily.temperature_2m_min ? daily.temperature_2m_min[i] : null;
            var code = i >= 1 ? (daily.weather_code || [])[i] : f.current && f.current.weather_code;
            if (args.about) {
                var chance = (daily.precipitation_probability_max || [])[i];
                return { text: say.weatherWill(args.about, pl.name, args.day || "today", chance, WMO[(daily.weather_code || [])[i]] || "", hi, lo, unit), open: open };
            }
            return { text: say.weather(pl.name, f.current ? f.current.temperature_2m : hi, unit, WMO[code] || "", args.day, hi, lo), open: open };
        });
    }).catch(function (e) {
        if (e && e.location) return blockedReply(e, { command: "weather", args: args });
        if (e && e.said) return { text: e.said };
        return launch(env, "org.webosphoenix.weather", {}).then(function () { return { text: say.noWeather() }; },
                                                                  function () { return { text: say.noWeather() }; });
    });
}

// Places, routes and travel times: Photon finds places as Maps does
// (lib/nearby.js: the closest of a kind, or a name nearest first) around
// where the device is; Valhalla (the FOSSGIS server Maps uses, apps/maps
// lib/providers.ts, no key) gives the time there, without traffic (no
// free source has live traffic, so it says so when asked). What it finds
// is shown as cards in the conversation, each opening Maps on itself
// (apps/maps lib/launch.ts: {place}, {destination, travelMode, navigate},
// {nearby}); Maps also opens behind the conversation on the same.
var VALHALLA = "https://valhalla1.openstreetmap.de", PHOTON = "https://photon.komoot.io";
var COSTING = { drive: "auto", walk: "pedestrian", bike: "bicycle" };
var MAPS_MODE = { drive: "drive", walk: "walk", bike: "cycle" };
function mapsPlace(p) { return { id: p.id, name: p.name, lat: p.lat, lon: p.lon, detail: p.address || "", category: p.category || "" }; }
function findPlaces(env, query, me) {
    return nearbyLib.find(function (u) { return getJson(env, u); }, PHOTON, query, me, env.lang.id);
}
function routeSummary(env, me, to, mode) {
    var q = { locations: [{ lat: me.lat, lon: me.lon }, { lat: to.lat, lon: to.lon }], costing: COSTING[mode], units: "kilometers" };
    return env.request({ method: "GET", url: VALHALLA + "/route?json=" + encodeURIComponent(JSON.stringify(q)),
                         headers: { Accept: "application/json", "X-Client-Id": "webos-phoenix-assistant" } }).then(function (r) {
        var j = r.status === 200 ? JSON.parse(r.body) : null, sum = j && j.trip && j.trip.summary;
        return sum ? { seconds: sum.time, km: sum.length } : null;
    }, function () { return null; });
}
// A place as a card: name; distance (and time there) and kind; address.
function placeCard(env, p, open, sum, mode) {
    var say = env.lang.say, imperial = env.units === "imperial";
    var sub = [sum ? say.shortTime(sum.seconds) + " " + say.byMode(mode) : "", say.shortDistance(sum ? sum.km * 1000 : p.meters, imperial), p.category]
        .filter(Boolean).join(" · ");
    return { title: p.name, subtitle: sub, detail: p.address || "", open: open };
}
function mapsOpen(params) { return { appId: MAPS_APP, params: params, title: "Maps" }; }
// The place the words name, and others like it (closest first).
function resolvePlace(env, words, me) {
    return findPlaces(env, words, me).then(function (list) {
        if (!list.length) throw Object.assign(new Error("no place"), { said: nearbyLib.isNearby(words) ? env.lang.say.noneNearby(nearbyLib.clean(words)) : env.lang.say.noPlace(words) });
        return list;
    });
}

// "coffee near me": the closest ones as cards; Maps behind with them all.
function nearby(args, env) {
    var say = env.lang.say, query = nearbyLib.clean(args.query) || String(args.query);
    var maps = mapsOpen({ nearby: query });
    return here(env, "places").then(function (me) {
        return findPlaces(env, query, me).then(function (list) {
            return launch(env, MAPS_APP, { nearby: query }).catch(function () {}).then(function () {
                if (!list.length) return { text: say.noneNearby(query), open: maps };
                var cat = nearbyLib.category(query);
                return { text: say.nearbyFound(cat ? cat.label : query, list[0].name, list[0].meters, env.units === "imperial", list.length), open: maps,
                         attachments: cards(list.slice(0, 5).map(function (p) { return placeCard(env, p, mapsOpen({ place: mapsPlace(p) })); })),
                         data: { places: list.slice(0, 5).map(mapsPlace) } };
            });
        });
    }).catch(function (e) {
        // The Assistant not yet allowed the position: asked once. Otherwise
        // (no fix, offline, no search server) Maps finds them itself, with
        // its own permission and its offline maps.
        if (e && e.location === "ask") return blockedReply(e, { command: "nearby", args: args });
        return launch(env, MAPS_APP, { nearby: query }).then(function () { return { text: say.nearby(query), open: maps }; });
    });
}

// "directions to the nearest coffee shop", "how do I get to Starbucks":
// the place (the closest), how long it takes, Start Navigation; others
// like it as cards too.
function directions(args, env) {
    var say = env.lang.say, dest = String(args.destination || "").trim(), mode = COSTING[args.mode] ? args.mode : "drive";
    var legacy = function () {
        return launch(env, MAPS_APP, { target: "mapto:" + dest }).then(function () {
            return { text: say.navigating(dest), open: mapsOpen({ target: "mapto:" + dest }) };
        });
    };
    // "Home" and the like are the user's own: Maps' saved places know them.
    if (/^(?:home|work)$/i.test(dest)) return legacy();
    return here(env, "places").then(function (me) {
        return resolvePlace(env, dest, me).then(function (list) {
            var to = list[0], target = { destination: mapsPlace(to), travelMode: MAPS_MODE[mode] };
            return routeSummary(env, me, to, mode).then(function (sum) {
                return launch(env, MAPS_APP, target).catch(function () {}).then(function () {
                    var others = list.slice(1, 4).map(function (p) {
                        return placeCard(env, p, mapsOpen({ destination: mapsPlace(p), travelMode: MAPS_MODE[mode] }));
                    });
                    return {
                        text: say.directionsTo(to.name, to.address, sum, mode, env.units === "imperial", others.length > 0),
                        attachments: cards([placeCard(env, to, mapsOpen(target), sum, mode)].concat(others)),
                        actions: [{ label: say.startNavigation(), open: mapsOpen(Object.assign({ navigate: true }, target)) }],
                        open: mapsOpen(target),
                        data: sum ? { seconds: sum.seconds, km: sum.km } : undefined
                    };
                });
            });
        });
    }).catch(function (e) {
        if (e && e.location === "ask") return blockedReply(e, { command: "navigate", args: args });
        if (e && e.said && !e.location) return { text: e.said, open: mapsOpen({ target: "mapto:" + dest }) };
        return legacy();
    });
}

// How long it takes to get somewhere from here.
function travel(args, env) {
    var say = env.lang.say, mode = COSTING[args.mode] ? args.mode : "drive";
    var maps = function (target) { return mapsOpen(target || {}); };
    if (!args.place) return Promise.resolve({ text: say.noTraffic(), open: maps() });
    return here(env, "places").then(function (me) {
        return resolvePlace(env, args.place, me).then(function (list) {
            var to = list[0], target = { destination: mapsPlace(to), travelMode: MAPS_MODE[mode] };
            return routeSummary(env, me, to, mode).then(function (sum) {
                if (!sum) throw Object.assign(new Error("no route"), { said: say.noRoute(to.name) });
                return { text: say.travelTime(to.name, sum.seconds, sum.km, mode, args.traffic, env.units === "imperial"), open: maps(target),
                         attachments: cards([placeCard(env, to, maps(target), sum, mode)]),
                         actions: [{ label: say.startNavigation(), open: maps(Object.assign({ navigate: true }, target)) }],
                         data: { seconds: sum.seconds, km: sum.km } };
            });
        });
    }).catch(function (e) {
        if (e && e.location) return blockedReply(e, { command: "travelTime", args: args });
        if (e && e.said) return { text: e.said, open: maps({ destination: args.place }) };
        return { text: say.noLookup(args.place), open: maps({ destination: args.place }) };
    });
}

function defaultSearchUrl(env, query) {
    return lunaCall(env, "luna://com.palm.universalsearch/getUniversalSearchList", {}).then(function (r) {
        var list = r.UniversalSearchList || [];
        var e = list.filter(function (x) { return x.id === r.defaultSearchEngine; })[0] || list[0];
        return e && e.url ? e.url : "https://www.google.com/search?q=#{searchTerms}";
    }, function () { return "https://www.google.com/search?q=#{searchTerms}"; }).then(function (u) {
        return u.replace("#{searchTerms}", encodeURIComponent(query));
    });
}

// ---- What an answer shows (attachments) --------------------------------------------------------
// Cards under the words ({type: "cards", items: [{title, subtitle,
// detail, open}]}), each opening its app on itself.
function whenShown(env, start, end, allDay) {
    var w = env.lang.whenText(start, end, allDay, env.now());
    return w.charAt(0).toUpperCase() + w.slice(1);
}
function cards(items) { return items.length ? [{ type: "cards", items: items.slice(0, 6) }] : undefined; }
function eventCard(env, e) {
    return { title: e.title, subtitle: whenShown(env, e.start, e.allDay ? null : e.end, e.allDay), detail: e.location || "",
             open: { appId: CALENDAR_APP, params: { showEventDetail: e.id }, title: "Calendar" } };
}

// ---- Calendar ----------------------------------------------------------------------------------

// The events in [from, to), repeats expanded: [{id, title, start, end, allDay, location}] by start.
function eventsIn(env, from, to) {
    return dbFind(env, "com.palm.calendarevent:1").then(function (all) {
        var out = [];
        all.forEach(function (ev) {
            // A child (one day of a repeating event changed, com.palm.app.calendar
            // EditView.js:1170-1185) is an event of its own; a deleted one is not.
            if (ev._del) return;
            var len = (Number(ev.dtend) || Number(ev.dtstart)) - Number(ev.dtstart);
            D.occurrences(ev, from, to).forEach(function (s) {
                out.push({ id: ev._id, title: ev.subject || "(no title)", start: s, end: s + len, allDay: !!ev.allDay, location: ev.location || "",
                           repeats: !!(ev.rrule && ev.rrule.freq) });
            });
        });
        return out.sort(function (a, b) { return (a.allDay === b.allDay ? 0 : a.allDay ? -1 : 1) || a.start - b.start; });
    });
}
// The calendar named (args.calendarId: "my Google calendar"), else the
// default; an account's event goes in its own kind, for its connector to
// send on (lib/commands-synergy.js pickCalendar).
function addEvent(args, env) {
    var say = env.lang.say, now = env.now();
    return synergy.pickCalendar(env, args.calendarId).then(function (picked) {
        var cal = picked && picked.calendar;
        if (!cal) return { text: say.noCalendar(), open: { appId: CALENDAR_APP, params: {}, title: "Calendar" } };
        var invited = (args.invitees || []).map(function (n) {
            return findPerson(env, n).then(function (p) { return p && emailOf(p) ? { email: emailOf(p), commonName: personName(p), organizer: false } : null; });
        });
        return Promise.all(invited).then(function (attendees) {
            attendees = attendees.filter(Boolean);
            var start = args.allDay ? D.startOfDay(args.start) : args.start;
            // All day: midnight to 23:59:59, as the Calendar app saves one; else an hour by default.
            var end = args.allDay ? D.at(start, 23, 59) + 59000 : (args.end > start ? args.end : start + 3600000);
            var ev = { _kind: picked.eventKind, calendarId: cal._id, accountId: cal.accountId || "",
                subject: String(args.title || "New event"), location: String(args.location || ""), note: String(args.note || ""),
                dtstart: start, dtend: end, allDay: !!args.allDay, tzId: timeZone(),
                rrule: args.repeat ? D.rrule(args.repeat, start) : null,
                alarm: [{ action: "display", alarmTrigger: { value: args.allDay ? "-P1D" : "-PT15M", valueType: "DURATION" } }],
                attendees: attendees, created: now, lastModified: now, transp: "OPAQUE" };
            return dbPut(env, [ev]).then(function (ids) {
                return { text: say.eventAdded(ev.subject, start, end, ev.allDay, now, ev.location, args.repeat, args.calendarName || ""),
                         data: { eventId: ids[0] },
                         open: { appId: CALENDAR_APP, params: { showEventDetail: ids[0] }, title: "Calendar" },
                         undo: { kind: "db", ids: ids, what: say.undoWhat.event(ev.subject) } };
            });
        });
    });
}
function agenda(args, env) {
    var say = env.lang.say, now = env.now(), today = D.startOfDay(now);
    var open = { appId: CALENDAR_APP, params: {}, title: "Calendar" };
    if (args.range === "next" || args.range === "find") {
        return eventsIn(env, args.range === "find" ? today : now, D.addDays(today, args.range === "find" ? 366 : 60)).then(function (evs) {
            if (args.range === "next") {
                var next = evs.filter(function (e) { return !e.allDay && e.start >= now; }).sort(function (a, b) { return a.start - b.start; })[0]
                    || evs.filter(function (e) { return e.start >= today; })[0];
                return { text: say.agendaNext(next || null, now), open: next ? { appId: CALENDAR_APP, params: { showEventDetail: next.id }, title: "Calendar" } : open,
                         attachments: next ? cards([eventCard(env, next)]) : undefined };
            }
            var q = String(args.query || "").replace(/\b(?:my|the|appointment|meeting|event)\b/g, " ");
            var hit = evs.filter(function (e) { return matches(e.title + " " + e.location, q); }).sort(function (a, b) { return a.start - b.start; })[0];
            return { text: say.agendaFound(args.query, hit || null, now), open: hit ? { appId: CALENDAR_APP, params: { showEventDetail: hit.id }, title: "Calendar" } : open,
                     attachments: hit ? cards([eventCard(env, hit)]) : undefined };
        });
    }
    var from = args.from !== undefined ? args.from : today, to = args.to !== undefined ? args.to : D.addDays(today, 1);
    var label = args.label || say.dayLabel(from, now);
    return eventsIn(env, from, to).then(function (evs) {
        if (args.range === "week") evs.sort(function (a, b) { return a.start - b.start; });
        return { text: say.agenda(evs, label, now), data: { count: evs.length }, open: open,
                 attachments: cards(evs.map(function (e) { return eventCard(env, e); })) };
    });
}

// ---- Alarms ------------------------------------------------------------------------------------

function niceDay(at, now) {
    // com.palm.app.clock utility/utilities.js nextAlarmDayText: "" today, "Tomorrow", else the weekday.
    var days = D.daysBetween(now, at);
    if (days <= 0) return "";
    if (days === 1) return "Tomorrow";
    return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][new Date(at).getDay()];
}
function scheduleAlarm(env, record, at) {
    // activitymanager.js setAlarmTimeout: "local" start, ring on launch.
    var local = localDate(at);
    return lunaCall(env, AM + "create", { start: true, replace: true, activity: {
        name: record.key, description: "com.palm.app.clock alarm: " + record.title, type: { foreground: true, persist: true },
        callback: { method: "palm://com.palm.applicationManager/launch",
                    params: { id: CLOCK_APP, params: { action: "ring", key: record.key, setTime: local } } },
        schedule: { start: local, local: true } } });
}
// When an alarm next rings (com.palm.app.clock utilities.js dateGetNext).
function nextRing(a, now) {
    for (var i = 0; i < 8; ++i) {
        var t = D.at(D.addDays(D.startOfDay(now), i), Number(a.hour), Number(a.minute));
        var wd = new Date(t).getDay();
        if (t <= now) continue;
        if (a.occurs === "weekdays" && (wd === 0 || wd === 6)) continue;
        if (a.occurs === "weekends" && wd !== 0 && wd !== 6) continue;
        return t;
    }
    return null;
}

// ---- Memos ---------------------------------------------------------------------------------------

// com.palm.app.notes app/models/Memo.js:111-180 getMemoPosition: a
// position string between two others (the wall sorts by it).
function memoPosition(left, right) {
    var distance, leftCharCode, i;
    for (i = 0; i < left.length && i < right.length && left.charAt(i) === right.charAt(i); i++) { /* first mismatch */ }
    function middleChar(a, b) { return String.fromCharCode(a + (b - a) / 2); }
    if (right.length === left.length && right.length === i) return left + "m";
    if (right.length === i) {
        var z = "z".charCodeAt(0);
        leftCharCode = left.charCodeAt(i);
        distance = z - leftCharCode;
        if (distance > 1) return left.substring(0, i) + middleChar(leftCharCode, z);
        return left.substring(0, i + 1) + memoPosition(left.substring(i + 1), "");
    }
    if (left.length === i) {
        var a = "a".charCodeAt(0), rc = right.charCodeAt(i);
        distance = rc - a;
        if (distance > 1) return left + middleChar(a, rc);
        return left + "a" + memoPosition("", right.substring(i + 1));
    }
    leftCharCode = left.charCodeAt(i);
    distance = right.charCodeAt(i) - leftCharCode;
    if (distance > 1) return left.substring(0, i) + middleChar(leftCharCode, right.charCodeAt(i));
    return left.substring(0, i + 1) + memoPosition(left.substring(i + 1), right.substring(i + 1));
}
var MEMO_COLORS = ["blue", "yellow", "green", "pink", "salmon"];

// ---- Tasks ---------------------------------------------------------------------------------------

// A list's name as people say it: "grocery", "groceries" and "the shopping
// list" are one list, as Siri's and Google Assistant's shopping list is (the
// sweep: "add batteries to the grocery list" made a second list beside
// Groceries); "to do", "tasks", "reminders": the default list ("").
function listKey(name) {
    // "Add milk to my list": the default one (it made a list called "My").
    var n = words(name).replace(/^(?:my|the|our)(?: |$)/, "").replace(/(?:^| )list$/, "").trim();
    if (/^(?:|to ?-?dos?|todos?|tasks?|reminders?|inbox)$/.test(n)) return "";
    if (/^(?:grocery|groceries|shopping|grocery shopping|food shopping|supermarket)$/.test(n)) return "grocery";
    return n.replace(/ies$/, "y").replace(/([^s])s$/, "$1");
}
function listNamed(lists, name) {
    var key = listKey(name), n = words(name);
    if (!key) return lists.filter(function (l) { return l.isDefault; })[0] || null;
    return lists.filter(function (l) { return words(l.name) === n; })[0]
        || lists.filter(function (l) { return listKey(l.name) === key; })[0]
        || lists.filter(function (l) { return words(l.name).indexOf(n) === 0; })[0] || null;
}
function taskList(env, name) {
    // One list by its id (an account's: lib/commands-synergy.js).
    if (name && name.id) return dbGet(env, name.id).then(function (l) { return l ? listOf(l, l.name) : taskList(env, ""); });
    return dbFind(env, "com.palm.tasklist:1").then(function (lists) {
        if (name && listKey(name)) {
            var hit = listNamed(lists, name);
            if (hit) return listOf(hit, hit.name);
            return dbPut(env, [{ _kind: "com.palm.tasklist:1", name: name, accountId: "", sortOrder: lists.length }])
                .then(function (ids) { return { id: ids[0], name: name, made: true }; });
        }
        var inbox = lists.filter(function (l) { return l.isDefault; })[0];
        if (inbox) return listOf(inbox, "");
        return dbPut(env, [{ _kind: "com.palm.tasklist:1", name: "Inbox", accountId: "", sortOrder: 0, isDefault: true }])
            .then(function (ids) { return { id: ids[0], name: "", made: false }; });
    });
}
// A list of an account's (Todoist, Microsoft To Do, Google Tasks) names the kind its tasks go in, so its
// connector sends them on, and the account (as Tasks does: @phoenix/luna tasks.ts save()).
function listOf(l, name) {
    var kind = typeof l.taskKind === "string" && /^[\w.-]+:\d+$/.test(l.taskKind) ? l.taskKind : "com.palm.task:1";
    return { id: l._id, name: name, made: false, kind: kind, accountId: l.accountId || "" };
}
function addTask(env, text, list, due, remind) {
    var now = env.now();
    return taskList(env, list).then(function (l) {
        var task = { _kind: l.kind || "com.palm.task:1", summary: String(text).trim(), due: due, allDay: false, completed: false,
            completedTime: null, priority: 0, listId: l.id, accountId: l.accountId || "", remind: remind ? due : null,
            uid: now.toString(36) + "-assistant@webosphoenix", createdTime: now, modifiedTime: now };
        return dbPut(env, [task]).then(function (ids) {
            var taskId = ids[0];
            var done = { task: task, taskId: taskId, list: l };
            if (!remind || !due) return done;
            return remindTask(env, taskId, due).then(function () { return done; });
        });
    });
}
// A task's reminder: the activity Tasks schedules (@phoenix/luna tasks.scheduleReminder).
function remindTask(env, taskId, due) {
    return lunaCall(env, AM + "create", { start: true, replace: true, activity: {
        name: "org.webosphoenix.tasks.remind." + taskId, description: "Tasks reminder",
        type: { foreground: true, persist: true }, schedule: { start: activityDate(due) },
        callback: { method: "palm://com.palm.applicationManager/launch",
                    params: { id: TASKS_APP, params: { reminder: taskId } } } } });
}

// ---- Email ---------------------------------------------------------------------------------------
// The newest email (from who, by name or address), and its words without markup.
// The email received, newest first: not what the user sent, drafted or
// deleted (their account's Sent, Outbox, Drafts and Trash folders, and
// their own address: the owner's "Read the last email I got." read the
// email the assistant had just sent for him).
function receivedEmails(env, who) {
    return Promise.all([dbFind(env, "com.palm.email:1"), dbFind(env, "com.palm.mail.account:1")]).then(function (got) {
        var own = {}, mine = {};
        got[1].forEach(function (a) {
            ["sentFolderId", "outboxFolderId", "draftsFolderId", "trashFolderId"].forEach(function (k) { if (a[k]) own[a[k]] = true; });
            if (a.email) mine[String(a.email).toLowerCase()] = true;
            if (a.username) mine[String(a.username).toLowerCase()] = true;
        });
        var w = String(who || "").trim();
        return got[0].filter(function (e) {
            if (e._del || (e.flags && e.flags.visible === false) || e.folderId === "outbox" || own[e.folderId]) return false;
            if (e.from && e.from.addr && mine[String(e.from.addr).toLowerCase()]) return false;
            return !w || matches((e.from ? (e.from.name || "") + " " + (e.from.addr || "") : ""), w);
        }).sort(function (a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
    });
}
function latestEmail(env, who) {
    return receivedEmails(env, who).then(function (list) { return list[0] || null; });
}
function textOf(e) {
    var body = ((e.parts || []).filter(function (p) { return p.type === "body"; })[0] || {}).content || "";
    return String(body).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
        .replace(/[ \t]+/g, " ").trim();
}

// ---- Calls, messages, events, lists: finding things -----------------------------------------------

var TELEPHONY = "luna://com.palm.telephony/";
// The call log (com.palm.phonecall:1, apps/phone lib/calllog.ts), newest first.
function phoneCalls(env) {
    return dbFind(env, "com.palm.phonecall:1").then(function (all) {
        return all.filter(function (c) { return !c._del; }).sort(function (a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
    });
}
// The last text message received.
function lastReceived(env) {
    return dbFind(env, "com.palm.smsmessage:1").then(function (all) {
        return all.filter(function (m) { return m.folder === "inbox" && (!m.flags || m.flags.visible !== false); })
            .sort(function (a, b) { return (b.localTimestamp || b.timestamp || 0) - (a.localTimestamp || a.timestamp || 0); })[0] || null;
    });
}
// The event words name ("dentist appointment", "my 3pm meeting tomorrow"):
// the next one from today whose title has the words, on the day and at
// the time said if said. -> {event, title, start} | null
function findEvent(env, said) {
    var now = env.now(), info = env.lang.extract(String(said || ""), now);
    var q = env.lang.eventWords ? env.lang.eventWords(info.rest) : info.rest;
    var r = env.lang.resolve(info, now, "day");
    // No day said: the next one still to come.
    var from = info.day !== undefined ? info.day : now, to = info.day !== undefined ? D.addDays(info.day, 1) : D.addDays(D.startOfDay(now), 366);
    var singular = q.split(" ").map(function (w) { return w.length > 3 ? w.replace(/s$/, "") : w; }).join(" ");
    return Promise.all([eventsIn(env, from, to), dbFind(env, "com.palm.calendarevent:1")]).then(function (got) {
        var evs = got[0].filter(function (e) {
            if (q && !matches(e.title + " " + e.location, q) && !matches(e.title + " " + e.location, singular)) return false;
            if (r.hasTime && info.clock) {
                var d = new Date(e.start), want = new Date(r.start);
                if (d.getHours() !== want.getHours() || d.getMinutes() !== want.getMinutes()) return false;
            }
            return q || r.hasTime;
        }).sort(function (a, b) { return a.start - b.start; });
        var e = evs[0];
        if (!e && q) {
            // A sentence for a name: an event of the coming year it names.
            var named = namedIn(got[0].filter(function (x) { return !info.day || x.start >= from; }), function (x) { return x.title; }, said);
            if (named.ambiguous) return { ambiguous: named.ambiguous };
            e = named.hit;
        }
        if (!e) return null;
        var rec = got[1].filter(function (x) { return x._id === e.id; })[0];
        return rec ? { event: rec, title: e.title, start: e.start } : null;
    });
}
// Free stretches of [from, to) around the events (not all-day ones).
function freeSlots(evs, from, to) {
    var busy = evs.filter(function (e) { return !e.allDay && e.end > from && e.start < to; }).sort(function (a, b) { return a.start - b.start; });
    var out = [], at = from;
    busy.forEach(function (e) {
        if (e.start - at >= 15 * 60000) out.push({ start: at, end: Math.min(e.start, to) });
        at = Math.max(at, e.end);
    });
    if (to - at >= 15 * 60000) out.push({ start: at, end: to });
    return out;
}

// ---- What the assistant can do, said (help) -----------------------------------------------------
// The overview's examples, by app (docs/AI-AND-MCP.md; grammar.test.ts
// checks that every one is understood as it stands).
var HELP_GROUPS = [
    { title: "Phone & Messages", examples: ["Call Mom", "Who called me?", "Call back", "Text Sam I'm running late", "Read my new messages", "Reply on my way"] },
    { title: "Email", examples: ["Do I have any new emails?", "Read my latest email", "Email Priya saying see you soon"] },
    { title: "Calendar", examples: ["What's on my calendar tomorrow?", "Add lunch with Sam Friday at noon", "Am I free tomorrow at 3?", "Move my dentist appointment to 4pm"] },
    { title: "Reminders, Tasks & Memos", examples: ["Remind me to call Mom at 6", "Add milk to my shopping list", "What's on my shopping list?", "New note: buy flowers"] },
    { title: "Clock", examples: ["Set an alarm for 7am weekdays", "Set a timer for 10 minutes", "What time is it in Tokyo?"] },
    { title: "Weather & Maps", examples: ["What's the weather tomorrow?", "Will it rain this afternoon?", "Coffee near me", "How long to drive to the airport?"] },
    { title: "Music, Photos & Files", examples: ["Play some music by Miles Davis", "What's playing?", "Show my photos from yesterday", "Find my file called budget"] },
    { title: "Settings & Device", examples: ["Turn on Wi-Fi", "Turn on the flashlight", "Set brightness to 50%", "What's my battery?", "How much storage do I have?"] },
    { title: "Answers", examples: ["What's 15% of 80?", "Convert 10 miles to km", "Search the web for webOS"] },
    { title: "Using Phoenix", examples: ["How do I close an app?", "How do I use Just Type?", "How do I go back?"] }
];
// What fits now: the time of day, the next event, what waits unread.
function helpNow(env) {
    var now = env.now(), h = new Date(now).getHours(), out = [];
    return Promise.all([eventsIn(env, now, now + 3 * 3600000).catch(function () { return []; }),
                        dbFind(env, "com.palm.smsmessage:1").catch(function () { return []; }),
                        dbFind(env, "com.palm.email:1").catch(function () { return []; }),
                        phoneCalls(env).catch(function () { return []; })]).then(function (got) {
        if (got[0].some(function (e) { return !e.allDay && e.start >= now; })) out.push("What's my next meeting?");
        if (got[1].some(function (m) { return m.folder === "inbox" && m.flags && m.flags.read === false; })) out.push("Read my new messages");
        if (got[3].some(function (c) { return c.type === "missed" && now - (c.timestamp || 0) < 86400000; })) out.push("Who called me?");
        if (got[2].some(function (e) { return e.flags && e.flags.read === false && e.flags.visible !== false; })) out.push("Do I have any new emails?");
        if (h >= 5 && h < 12) out.push("What's the weather today?", "What's on my calendar today?");
        else if (h >= 17) out.push("What's on my calendar tomorrow?", "Set an alarm for 7am");
        else out.push("Am I free at 4?", "Remind me to call Mom at 6");
        return out.filter(function (x, i) { return out.indexOf(x) === i; }).slice(0, 4);
    });
}

// ---- The run ------------------------------------------------------------------------------------

function runInner(cmd, args, env) {
    var say = env.lang.say, now = env.now();
    var detailed = details.run(cmd, args, env) || everyday.run(cmd, args, env);
    if (detailed) return detailed;
    var connected = synergy.run(cmd, args, env);
    if (connected) return connected;
    var searched = phoneSearch.run(cmd, args, env);
    if (searched) return searched;
    switch (cmd.id) {
    case "call":
        // An emergency call, its countdown over: Phone's emergency window,
        // which the shell opens over everything, the lock screen too (a
        // card's call is behind it there), and which calls at once
        // (org.webosphoenix.system emergencyCall: the runtime's, services/shellhost's);
        // Phone's card where the shell cannot.
        return (args.emergency ? lunaCall(env, "luna://org.webosphoenix.system/emergencyCall", { number: args.number, countdown: 0 }) : Promise.reject(null))
            .catch(function () { return launch(env, "org.webosphoenix.phone", { number: args.number, dial: true }); })
            // An emergency call: with Text My Location to the emergency contacts (lib/commands-sos.js).
            .then(function () { return args.emergency ? everyday.sosOffer(env, args.number) : []; })
            .then(function (actions) {
                return Object.assign({ text: say.calling(args.name || args.number), open: { appId: "org.webosphoenix.phone", params: {}, title: "Phone" } },
                                     actions.length ? { actions: actions } : {}, args.emergency ? { data: { opened: true } } : {});
            });
    case "text":
        if (!String(args.message || "").trim())
            return launch(env, MESSAGING_APP, { to: args.number, name: args.name || "" })
                .then(function () { return { text: say.composing(args.name || args.number), open: { appId: MESSAGING_APP, params: { to: args.number, name: args.name || "" }, title: "Messaging" } }; });
        return lunaCall(env, "luna://org.webosports.service.messaging/putMessage", { message: {
            _kind: "com.palm.smsmessage:1", folder: "outbox", status: "pending", serviceName: "sms",
            messageText: String(args.message), to: [{ addr: args.number, name: args.name || "" }],
            localTimestamp: now, timestamp: now, flags: { visible: true, read: true } } })
            .then(function () { return { text: say.sent(args.name || args.number), open: { appId: MESSAGING_APP, params: {}, title: "Messaging" } }; });
    case "readMessages":
        return Promise.all([dbFind(env, "com.palm.smsmessage:1"), people(env)]).then(function (got) {
            var all = got[1], who = String(args.who || "").trim();
            var msgs = got[0].filter(function (m) { return m.folder === "inbox" && (!m.flags || m.flags.visible !== false); });
            var finding = who ? findPerson(env, who) : Promise.resolve(null);
            return finding.then(function (p) {
                if (who && !p) return { text: say.noSuchContact(who) };
                if (p) msgs = msgs.filter(function (m) { return (p.phoneNumbers || []).some(function (n) { return m.from && samePhone(n.value, m.from.addr); }); });
                msgs.sort(function (a, b) { return (b.localTimestamp || b.timestamp || 0) - (a.localTimestamp || a.timestamp || 0); });
                // The unread ones ("any new texts"): how many, and the newest read out.
                var unread = args.unread ? msgs.filter(function (m) { return m.flags && m.flags.read === false; }) : null;
                if (unread && !unread.length) return { text: say.noUnreadMessages(), open: { appId: MESSAGING_APP, params: {}, title: "Messaging" } };
                var last = (unread || msgs)[0];
                if (!last) return { text: p ? say.noMessagesFrom(personName(p)) : say.lastMessage("") };
                var nameOf = function (m) { return (m.from && (m.from.name || nameForPhone(all, m.from.addr) || m.from.addr)) || "Someone"; };
                var from = nameOf(last);
                var threadOf = function (m) { return { appId: MESSAGING_APP, params: m.threadId ? { threadId: m.threadId } : {}, title: "Messaging" }; };
                var said = say.lastMessage(from, last.messageText || "", last.localTimestamp || last.timestamp, now);
                return { text: unread ? say.unreadMessages(unread.length) + " " + said : said, open: threadOf(last),
                         actions: [{ label: say.replyTo(from), run: { command: "replyMessage", args: { message: "", ask: true } } }],
                         attachments: cards((unread || [last]).map(function (m) {
                             return { title: nameOf(m), subtitle: whenShown(env, m.localTimestamp || m.timestamp, null, false), detail: m.messageText || "", open: threadOf(m) };
                         })) };
            });
        });
    case "email":
        if (!args.addr && (args.draft || !String(args.body || "").trim())) {
            // A draft for the user to finish: Email's compose with the words, no recipient yet.
            var draftParams = { summary: String(args.subject || ""), text: String(args.body || "") };
            return launch(env, EMAIL_APP, draftParams)
                .then(function () { return { text: say.emailDraft(args.subject, args.body), open: { appId: EMAIL_APP, params: draftParams, title: "Email" } }; });
        }
        if (!String(args.body || "").trim())
            return launch(env, EMAIL_APP, { recipients: [{ type: "email", role: 1, value: args.addr, contactDisplay: args.name || args.addr }],
                                            summary: String(args.subject || "") })
                .then(function () { return { text: say.emailComposing(args.name || args.addr), open: { appId: EMAIL_APP, params: {}, title: "Email" } }; });
        return dbFind(env, "com.palm.mail.account:1").then(function (accounts) {
            var acct = accounts[0];
            if (!acct) return { text: say.noMailAccount() };
            var body = String(args.body).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>");
            var email = { from: { addr: acct.email || acct.username || "", name: acct.realName || "", type: "from" },
                to: [{ addr: args.addr, name: args.name || "", type: "to" }], subject: String(args.subject || ""),
                parts: [{ type: "body", mimeType: "text/html", content: body }], timestamp: now, flags: { visible: true, read: true } };
            return lunaCall(env, "luna://com.palm.smtp/sendMail", { accountId: acct.accountId, email: email })
                .then(function () { return { text: say.emailSent(args.name || args.addr), open: { appId: EMAIL_APP, params: {}, title: "Email" } }; });
        });
    case "searchEmail":
        return dbFind(env, "com.palm.email:1").then(function (all) {
            var q = String(args.query || "").trim();
            var hits = all.filter(function (e) {
                if (e.flags && e.flags.visible === false) return false;
                if (args.unread && e.flags && e.flags.read) return false;
                if (!q) return true;
                var from = e.from ? (e.from.name || "") + " " + (e.from.addr || "") : "";
                return args.from ? matches(from, q) : matches([e.subject, from, e.summary].join(" "), q);
            }).sort(function (a, b) { return (b.timestamp || 0) - (a.timestamp || 0); });
            return { text: say.emailsFound(args.unread ? (q || "") : q, hits.map(function (e) { return { subject: e.subject, from: e.from && (e.from.name || e.from.addr) }; }), args.unread),
                     open: { appId: EMAIL_APP, params: hits.length === 1 ? { emailId: hits[0]._id } : {}, title: "Email" },
                     attachments: cards(hits.map(function (e) {
                         return { title: e.subject || "(no subject)", subtitle: e.from ? e.from.name || e.from.addr : "", detail: e.summary || "",
                                  open: { appId: EMAIL_APP, params: { emailId: e._id }, title: "Email" } };
                     })) };
        });
    case "event":
        return addEvent(args, env);
    case "agenda":
        return agenda(args, env);
    case "timer": {
        var id = "assistant.timer." + now.toString(36) + Math.random().toString(36).slice(2, 6);
        var label = String(args.label || "");
        // A sleep timer pauses whatever plays when it ends, and rings
        // nothing: the media key the player with the audio focus acts on
        // (as "pause" does), straight from the activity.
        var sleep = !!args.sleep || /^sleep$/i.test(label);
        if (sleep) label = "sleep";
        var callback = sleep ? { method: "luna://org.webosphoenix.system/mediaKey", params: { key: "pause" } }
            : { method: "palm://com.palm.applicationManager/launch",
                params: { id: ASSISTANT_APP, params: { timerDone: { id: id, label: label, seconds: args.seconds } } } };
        return lunaCall(env, AM + "create", { start: true, replace: true, activity: {
            name: id, description: (sleep ? "Assistant sleep timer" : "Assistant timer" + (label ? ": " + label : "")),
            type: { foreground: true, persist: true },
            schedule: { start: activityDate(now + args.seconds * 1000) },
            callback: callback } })
            .then(function () {
                env.storage.set("assistant:timer:" + id, { id: id, label: label, seconds: args.seconds, ends: now + args.seconds * 1000, sleep: sleep });
                return { text: sleep ? say.sleepTimerSet(args.seconds) : say.timerSet(args.seconds, label), data: { timer: id, ends: now + args.seconds * 1000 },
                         undo: { kind: "timer", ids: [id], what: say.undoWhat.timer() } };
            });
    }
    case "timerStatus":
        return Promise.resolve({ text: say.timerLeft(runningTimers(env), now) });
    case "timerCancel": {
        var want = String(args.label || "").toLowerCase(), list = runningTimers(env);
        var cancel = list.filter(function (x) { return !want || String(x.label).toLowerCase() === want; });
        if (!args.all && !want && cancel.length > 1) cancel = cancel.slice(0, 1);
        return Promise.all(cancel.map(function (x) {
            env.storage.remove("assistant:timer:" + x.id);
            return lunaCall(env, AM + "cancel", { activityName: x.id }).catch(function () { return null; });
        })).then(function () { return { text: say.timerCancelled(cancel.length, want) }; });
    }
    case "stopwatch": {
        var sw = env.storage.get("assistant:stopwatch") || { running: false, startedAt: 0, elapsed: 0 };
        var elapsed = sw.elapsed + (sw.running ? now - sw.startedAt : 0), act = args.action || "status";
        if (act === "start") sw = { running: true, startedAt: now, elapsed: 0 };
        else if (act === "resume") sw = { running: true, startedAt: now, elapsed: elapsed };
        else if (act === "stop") sw = { running: false, startedAt: 0, elapsed: elapsed };
        else if (act === "reset") sw = { running: false, startedAt: 0, elapsed: 0 };
        else if (!sw.running && !sw.elapsed) act = "none";
        env.storage.set("assistant:stopwatch", sw);
        return Promise.resolve({ text: say.stopwatch(act, elapsed), data: { elapsed: elapsed } });
    }
    case "alarm": {
        // As the Clock makes one (alarmdbmanager.js objBlankAlarm, createBlankAlarm).
        var at = new Date(args.time), key = "clockAlarm" + now;
        var h = at.getHours(), m = at.getMinutes(), occurs = args.repeat && args.repeat !== "once" ? args.repeat : "once";
        var record = { _kind: "com.palm.clock.alarm:1", key: key, title: String(args.label || "Alarm"), occurs: occurs,
            hour: h, minute: m, timezoneOffset: -at.getTimezoneOffset() / 60,
            niceTime: (h % 12 || 12) + ":" + pad(m) + " " + (h < 12 ? "AM" : "PM"), niceDay: niceDay(args.time, now), enabled: true,
            alarmSoundFile: "/usr/palm/sounds/alert.wav", alarmSoundTitle: "Alert", snoozed: false, hideSnoozeTime: false };
        return dbPut(env, [record]).then(function (ids) {
            return scheduleAlarm(env, record, at).then(function () {
                var text = say.alarmSet(args.time, now, args.label, occurs);
                if (args.unrepeated) text += " " + say.alarmRepeatNot(args.unrepeated);
                return { text: text, open: { appId: CLOCK_APP, params: {}, title: "Clock" }, data: { alarmId: ids[0] },
                         undo: { kind: "alarm", ids: ids, keys: [key], what: say.undoWhat.alarm(record.niceTime) } };
            });
        });
    }
    case "alarmList":
        return dbFind(env, "com.palm.clock.alarm:1").then(function (all) {
            all.sort(function (a, b) { return (a.hour * 60 + a.minute) - (b.hour * 60 + b.minute); });
            // "When's my next alarm", "how long until my alarm goes off": the one to ring first, when.
            if (args.next) {
                var rings = all.filter(function (a) { return a.enabled !== false && !a._del; })
                    .map(function (a) { return nextRing(a, now); }).filter(function (t) { return t; }).sort(function (a, b) { return a - b; });
                return { text: say.nextAlarm(rings.length ? rings[0] : null, now), open: { appId: CLOCK_APP, params: {}, title: "Clock" } };
            }
            return { text: say.alarmsList(all), open: { appId: CLOCK_APP, params: {}, title: "Clock" } };
        });
    case "alarmManage": {
        var cancels = (args.keys || []).map(function (k) { return lunaCall(env, AM + "cancel", { activityName: k }).catch(function () { return null; }); });
        if (args.action === "delete") {
            return Promise.all(cancels).then(function () { return lunaCall(env, DB + "del", { ids: args.ids }); })
                .then(function () { return { text: say.alarmsDeleted(args.ids.length), open: { appId: CLOCK_APP, params: {}, title: "Clock" } }; });
        }
        return Promise.all(cancels).then(function () {
            return lunaCall(env, DB + "merge", { objects: args.ids.map(function (i) { return { _id: i, enabled: false }; }) });
        }).then(function () {
            return { text: say.alarmsOff(args.items), open: { appId: CLOCK_APP, params: {}, title: "Clock" },
                     undo: { kind: "alarmOn", ids: args.ids, what: "turn " + (args.items.length === 1 ? "that alarm" : "those alarms") + " back on" } };
        });
    }
    case "reminder":
        return addTask(env, args.text, "", args.due > now ? args.due : null, true).then(function (r) {
            return { text: say.reminderSet(r.task.summary, r.task.due, now), open: { appId: TASKS_APP, params: { taskId: r.taskId }, title: "Tasks" },
                     data: { taskId: r.taskId },
                     undo: { kind: "db", ids: [r.taskId], activities: r.task.due ? ["org.webosphoenix.tasks.remind." + r.taskId] : [], what: say.undoWhat.task(r.task.summary) } };
        });
    case "task":
        return addTask(env, args.text, args.listId ? { id: args.listId } : args.list || "", args.due || null, false).then(function (r) {
            return { text: say.taskAdded(r.task.summary, r.list.name, r.task.due, now, r.list.made),
                     open: { appId: TASKS_APP, params: { taskId: r.taskId }, title: "Tasks" }, data: { taskId: r.taskId },
                     undo: { kind: "db", ids: r.list.made ? [r.taskId, r.list.id] : [r.taskId], what: say.undoWhat.task(r.task.summary) } };
        });
    case "note":
        return dbFind(env, "com.palm.note:1").then(function (memos) {
            memos.sort(function (a, b) { return String(a.position || "") < String(b.position || "") ? -1 : 1; });
            var first = memos[0];
            // Escaped as Memos keeps a memo made from Just Type (com.palm.app.notes
            // app/views/GridView.js:262), its title the stored text's first 50
            // characters (app/models/Memo.js:76): lib/memotext.js.
            var stored = memoText.escape(String(args.text).trim());
            var memo = { _kind: "com.palm.note:1", text: stored, title: memoText.fields(stored).title,
                color: first ? MEMO_COLORS[(MEMO_COLORS.indexOf(first.color) + 1) % MEMO_COLORS.length] : "yellow",
                position: memoPosition("a", (first && first.position) || "z"), createdTimestamp: now, modifiedTimestamp: now };
            return dbPut(env, [memo]).then(function (ids) {
                // Memos opened on it ({memoId}: compat GridView.js), which also
                // makes a running Memos read its memos again.
                return { text: say.noteSaved(), open: { appId: MEMOS_APP, params: { memoId: ids[0] }, title: "Memos" }, data: { memoId: ids[0] },
                         undo: { kind: "db", ids: ids, what: say.undoWhat.note() } };
            });
        });
    case "findNotes":
        return dbFind(env, "com.palm.note:1").then(function (memos) {
            var q = String(args.query || "").trim();
            // Each by the words Memos shows (lib/memotext.js), matched, said and on its card.
            var hits = memos.map(function (n) { return Object.assign({}, n, { text: memoText.plain(n.text), title: memoText.plain(n.title) }); })
                .filter(function (n) { return !q || matches(n.text || n.title, q); })
                .sort(function (a, b) { return (b.modifiedTimestamp || 0) - (a.modifiedTimestamp || 0); });
            return { text: say.notesFound(q, hits), open: { appId: MEMOS_APP, params: {}, title: "Memos" },
                     attachments: cards(hits.map(function (n) {
                         var text = String(n.text || n.title || "");
                         return { title: text.split("\n")[0].slice(0, 60), detail: text.split("\n").slice(1).join("\n").trim(), open: { appId: MEMOS_APP, params: { memoId: n._id }, title: "Memos" } };
                     })) };
        });
    case "contactAdd": {
        if (args.update && args.personId) return addToContact(args, env);
        // As runtime/sample-data.js and the contacts linker store a local
        // contact: the contact in the profile account, and its person.
        return dbFind(env, "com.palm.account:1").then(function (accounts) {
            var profile = accounts.filter(function (a) { return a.templateId === "com.palm.palmprofile"; })[0];
            var parts = String(args.name).trim().split(/\s+/);
            var given = parts.length > 1 ? parts.slice(0, -1).join(" ") : parts[0], family = parts.length > 1 ? parts[parts.length - 1] : "";
            var name = { givenName: given, familyName: family, middleName: "", honorificPrefix: "", honorificSuffix: "" };
            var type = "type_" + (args.label || "mobile");
            var phones = args.number ? [{ value: phoneShown(args.number), type: type, primary: true }] : [];
            var emails = args.email ? [{ value: String(args.email), type: "type_home", primary: true }] : [];
            return lunaCall(env, DB + "reserveIds", { count: 2 }).then(function (r) {
                var cid = r.ids[0], pid = r.ids[1];
                var contact = { _id: cid, _kind: "com.palm.contact.palmprofile:1", accountId: profile ? profile._id : "", name: name, nickname: "",
                    emails: emails, phoneNumbers: phones, addresses: [], organizations: [], urls: [], ims: [], photos: [], relations: [], tags: [],
                    birthday: "", anniversary: "", gender: "", note: "" };
                var norm = normalizedPhone(args.number);
                var person = { _id: pid, _kind: "com.palm.person:1", contactIds: [cid], name: name, names: [name], nickname: "",
                    emails: emails.map(function (e) { return Object.assign({ normalizedValue: e.value.toLowerCase(), favoriteData: {} }, e); }),
                    phoneNumbers: phones.map(function (p) { return Object.assign({ normalizedValue: norm, speedDial: "", favoriteData: {} }, p); }),
                    addresses: [], organization: { name: "", title: "", department: "", type: "", description: "", startDate: "", endDate: "", location: {} },
                    urls: [], ims: [], notes: [], relations: [],
                    photos: { accountId: "", bigPhotoId: "", bigPhotoPath: "", contactId: "", listPhotoPath: "", listPhotoSource: "", squarePhotoId: "", squarePhotoPath: "" },
                    birthday: "", anniversary: "", gender: "", favorite: false, ringtone: { location: "", name: "" }, reminder: "", launcherId: "",
                    sortKey: (family || given ? (family + "\t" + given) : "").toLowerCase(),
                    searchTerms: [(given.charAt(0) + family).toLowerCase(), (family + given).toLowerCase()] };
                return dbPut(env, [contact, person]).then(function () {
                    return { text: say.contactAdded(String(args.name)), open: { appId: CONTACTS_APP, params: { launchType: "showPerson", id: pid }, title: "Contacts" },
                             data: { personId: pid, contactId: cid },
                             undo: { kind: "db", ids: [cid, pid], what: say.undoWhat.contact(String(args.name)) } };
                });
            });
        });
    }
    case "contactInfo":
        return findPerson(env, args.who).then(function (p) {
            if (!p) return { text: say.noSuchContact(args.who) };
            var value = "";
            if (args.what === "email") value = emailOf(p) || "";
            else if (args.what === "birthday") value = p.birthday || "";
            else if (args.what === "address") {
                var a = (p.addresses || [])[0];
                value = a ? [a.streetAddress, a.locality, a.region, a.postalCode].filter(Boolean).join(", ") : "";
            } else value = numberOf(p, args.label) || "";
            var person = { appId: CONTACTS_APP, params: { launchType: "showPerson", id: p._id }, title: "Contacts" };
            return { text: say.contactInfo(personName(p), args.what || "phone", value), open: person,
                     attachments: cards([{ title: personName(p), subtitle: [numberOf(p), emailOf(p)].filter(Boolean).join(" · "), open: person }]) };
        });
    case "toggle": {
        var setting = args.setting, fn = TOGGLE_RUN[setting];
        if (!fn) return Promise.resolve({ text: say.failed("unknown setting " + setting) });
        var target = args.state === "toggle"
            ? TOGGLE_STATE[setting](env).then(function (on) { return !on; }) : Promise.resolve(args.state === "on");
        return target.then(function (on) {
            return fn(env, on).then(function (r) { return { text: setting === "dnd" ? say.dnd(on) : setting === "vpn" && on && r && r.profile ? say.vpnOn(r.profile) : say.toggled(setting, on) }; },
                function (e) {
                    if (heldBySwitch(e))
                        return { text: say.heldBySwitch(setting), failed: true };
                    // Settings knows what is missing (the hotspot's password, a VPN profile).
                    var page = { hotspot: "hotspot", vpn: "vpn" }[setting];
                    if (!page) throw e;
                    return { text: e.said || say.toggleFailed(setting, e.message), failed: true,
                             open: { appId: SETTINGS_APP, params: { page: page }, title: say.settingsTitle(page) } };
                });
        });
    }
    case "media":
        // What is playing: what the player last told the system
        // (org.webosphoenix.system getNowPlaying; @phoenix/luna postNowPlaying).
        if (args.action === "status") {
            return lunaCall(env, "luna://org.webosphoenix.system/getNowPlaying", {}).then(function (r) { return r.nowPlaying || null; }, function () { return null; })
                .then(function (np) {
                    var appId = (np && np.appId) || "org.webosphoenix.music";
                    var player = { appId: appId, params: {}, title: appId === "org.webosphoenix.podcasts" ? "Podcasts" : "Music" };
                    if (!np || !np.title) return { text: say.nowPlaying(null), open: player };
                    return { text: say.nowPlaying(np), open: player,
                             attachments: cards([{ title: np.title, subtitle: [np.artist, np.album].filter(Boolean).join(" · "), open: player }]),
                             actions: [{ label: np.playing ? say.pauseIt() : say.playIt(), run: { command: "media", args: { action: np.playing ? "pause" : "play" } } },
                                       { label: say.nextOne(), run: { command: "media", args: { action: "next" } } }] };
                });
        }
        return lunaCall(env, "luna://org.webosphoenix.system/mediaKey", { key: args.action })
            .then(function () { return { text: say.media(args.action) }; });
    case "volume":
        return lunaCall(env, AUDIO + "master/getVolume", {}).then(function (r) {
            var st = r.volumeStatus || r, v = Number(st.volume) || 0;
            if (args.action === "status") return { text: say.volume(v, !!st.muted) };
            if (args.action === "mute" || args.action === "unmute")
                return lunaCall(env, AUDIO + "master/muteVolume", { mute: args.action === "mute" }).then(function () { return { text: say.muted(args.action === "mute") }; },
                    function (e) { if (heldBySwitch(e)) return { text: say.heldBySwitch("mute"), failed: true }; throw e; });
            var nv = args.action === "set" ? Number(args.level) : v + (args.action === "up" ? 10 : -10);
            nv = Math.max(0, Math.min(100, Math.round(nv)));
            var stillMuted = false;
            return lunaCall(env, AUDIO + "master/setVolume", { volume: nv }).then(function () {
                // (Held muted by the switch: the volume set, the sound still off.)
                return st.muted ? lunaCall(env, AUDIO + "master/muteVolume", { mute: false })
                    .catch(function (e) { if (!heldBySwitch(e)) throw e; stillMuted = true; }) : null;
            }).then(function () { return { text: stillMuted ? say.volume(nv, true) + " " + say.heldBySwitch("mute") : say.volume(nv, false) }; });
        });
    case "brightness":
        return lunaCall(env, "luna://com.palm.display/control/getProperty", { properties: ["maximumBrightness"] }).then(function (r) {
            var v = Number(r.maximumBrightness) || 50;
            var nv = args.action === "set" ? Number(args.level) : v + (args.action === "up" ? 20 : -20);
            nv = Math.max(1, Math.min(100, Math.round(nv)));
            return lunaCall(env, "luna://com.palm.display/control/setProperty", { maximumBrightness: nv }).then(function () { return { text: say.brightness(nv) }; });
        });
    case "screenshot":
        return lunaCall(env, "luna://com.palm.systemmanager/takeScreenShot", { file: "" }).then(function () {
            return { text: say.screenshot(), open: { appId: PHOTOS_APP, params: {}, title: "Photos" } };
        });
    case "lock":
        return lunaCall(env, "luna://com.palm.display/control/setState", { state: "off" }).then(function () { return { text: say.locked() }; });
    case "battery":
        return Promise.all([lunaCall(env, "luna://com.palm.power/com/palm/power/batteryStatusQuery", {}),
                            lunaCall(env, "luna://com.palm.power/com/palm/power/chargerStatusQuery", {}).catch(function () { return {}; })])
            .then(function (r) {
                return { text: say.battery(Math.round(r[0].percent_ui !== undefined ? r[0].percent_ui : r[0].percent), !!(r[1].Charging || r[1].Connected)),
                         open: { appId: SETTINGS_APP, params: { page: "battery" }, title: "Battery" } };
            });
    case "settings":
        return launch(env, SETTINGS_APP, args.page ? { page: args.page } : {}).then(function () {
            return { text: say.openingSettings(args.page), open: { appId: SETTINGS_APP, params: args.page ? { page: args.page } : {}, title: "Settings" } };
        });
    case "open":
        // A launch point's own params (Settings' panes: {page}).
        return launch(env, args.appId, args.params || {}).then(function () {
            return { text: say.opening(args.title || args.appId), open: { appId: args.appId, params: args.params || {}, title: args.title || args.appId } };
        });
    case "navigate":
        return directions(args, env);
    case "distance":
        // "How far is the nearest pharmacy": the closest one, found as Maps finds it.
        if (nearbyLib.isNearby(args.place)) {
            return here(env, "distance").then(function (me) {
                return resolvePlace(env, args.place, me).then(function (list) {
                    var p = list[0], open = mapsOpen({ place: mapsPlace(p) });
                    return { text: say.distance(p.name, p.meters / 1000, env.units === "imperial"), open: open, attachments: cards([placeCard(env, p, open)]) };
                });
            }).catch(function (e) {
                if (e && e.location) return blockedReply(e, { command: "distance", args: args });
                return { text: e && e.said ? e.said : say.noLookup(args.place) };
            });
        }
        return Promise.all([geocode(env, args.place).catch(function (e) { throw e.said ? e : Object.assign(e, { said: say.noLookup(args.place) }); }),
                            here(env, "distance")]).then(function (r) {
            var a = r[0], b = r[1], rad = Math.PI / 180;
            var x = Math.sin((a.lat - b.lat) * rad / 2), y = Math.sin((a.lon - b.lon) * rad / 2);
            var km = 2 * 6371 * Math.asin(Math.sqrt(x * x + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * y * y));
            return { text: say.distance(a.name || args.place, km, env.units === "imperial"),
                     open: { appId: MAPS_APP, params: { target: "mapto:" + args.place }, title: "Maps" } };
        }).catch(function (e) {
            if (e && e.location) return blockedReply(e, { command: "distance", args: args });
            if (e && e.said) return { text: e.said };
            throw e;
        });
    case "locationAccess":
        // The Assistant's own grant: the row Settings > Location Services
        // lists (and Settings > Assistant's Location row) changes the same.
        return lunaCall(env, LOCATION_PERMISSIONS + "setPermission", { appId: ASSISTANT_APP, allowed: !!args.allow })
            .then(function () { return { text: say.locationAccess(!!args.allow) }; });
    case "photos":
        // The pictures shown in the conversation (attachments: the first 12,
        // each opening Photos on itself) and, unless only how many was
        // asked, in Photos too: just those (its imageList of several), behind
        // the conversation; "Open Photos" brings it forward.
        // What they are of ("photos of flowers"): nothing on the device
        // labels pictures by what is in them, so only an album's (its
        // folder's) or a file's name can say; else it says so and offers Photos.
        var about = String(args.about || "").toLowerCase().trim();
        var stems = about.split(/[^a-z0-9]+/).filter(function (w) { return w.length > 1; }).map(function (w) { return w.replace(/(?:es|s)$/, "").slice(0, 6); });
        return dbFind(env, "com.palm.media.image.file:1").then(function (all) {
            var hits = all.filter(function (p) {
                var t = Number(p.createdTime) || Number(p.modifiedTime) || 0;
                if (args.screenshots && !/\/screencaptures\//.test(String(p.path))) return false;
                if (stems.length) {
                    var name = String(p.path).toLowerCase().replace(/^\/media\/internal\//, "");
                    if (!stems.every(function (w) { return name.indexOf(w) >= 0; })) return false;
                }
                return args.from === undefined || args.from === null || (t >= args.from && t < args.to);
            }).sort(function (a, b) { return (Number(b.createdTime) || 0) - (Number(a.createdTime) || 0); });
            var what = args.screenshots ? "screenshot" : "photo";
            var photosApp = function (params) { return { appId: PHOTOS_APP, params: params, title: "Photos" }; };
            if (stems.length && !hits.length) return { text: say.photosByContent(about, what), open: photosApp({}) };
            if (!hits.length) return { text: say.photos(0, args.label, what), open: photosApp({}) };
            var list = { results: hits.slice(0, 200).map(function (p) { return { file_path: p.path }; }),
                         title: args.label ? say.photosTitle(args.label, what) : "" };
            var shown = { type: "images", total: hits.length, items: hits.slice(0, 12).map(function (p) {
                return { path: p.path, open: photosApp({ imageList: { results: [{ file_path: p.path }] } }) };
            }) };
            var out = { text: (stems.length ? say.photosNamed(about, what) + " " : "") + say.photos(hits.length, args.label, what, !args.count, args.count),
                        open: photosApp({ imageList: list }),
                        attachments: [shown], data: { count: hits.length } };
            if (args.count) return out;
            return launch(env, PHOTOS_APP, { imageList: list }).then(function () { return out; });
        });
    case "play":
        return launch(env, "org.webosphoenix.music", { play: String(args.query || "") })
            .then(function () { return { text: say.playing(args.query), open: { appId: "org.webosphoenix.music", params: {}, title: "Music" } }; });
    case "weather":
        return weather(args, env);
    case "convert": {
        if (!args.currency) {
            var out = units.convert(args.value, args.from, args.to);
            if (out === null) return Promise.resolve({ text: say.notSameKind() });
            return Promise.resolve({ text: say.converted(units.round(Number(args.value)), args.from, units.round(out), args.to), data: { value: out } });
        }
        if (args.from === args.to) return Promise.resolve({ text: say.currency(args.value, args.from, args.value, args.to, "") });
        return getJson(env, "https://api.frankfurter.app/latest?amount=" + encodeURIComponent(args.value) + "&from=" + args.from + "&to=" + args.to)
            .then(function (r) {
                var v = r.rates && r.rates[args.to];
                if (typeof v !== "number") throw new Error("no rate");
                return { text: say.currency(units.round(Number(args.value)), args.from, v.toFixed(2), args.to, r.date || ""), data: { value: v } };
            }, function () { return { text: say.noRates(), offerWeb: true }; });
    }
    case "worldTime": {
        var zone = places.zoneOf(args.place);
        var named = zone ? Promise.resolve({ timezone: zone, name: args.place.replace(/\b[a-z]/g, function (c) { return c.toUpperCase(); }) })
            : geocode(env, args.place).catch(function (e) { return { error: e }; });
        return named.then(function (p) {
            if (p.error || !p.timezone) return { text: p.error && p.error.said ? p.error.said : say.noZone(args.place) };
            var fmt;
            try { fmt = new Intl.DateTimeFormat("en-US", { timeZone: p.timezone, hour: "numeric", minute: "2-digit", weekday: "long", hour12: true }); }
            catch (e) { return { text: say.noZone(args.place) }; }
            var parts = {};
            fmt.formatToParts(new Date(now)).forEach(function (x) { parts[x.type] = x.value; });
            // The hours between here and there.
            var there = new Date(new Date(now).toLocaleString("en-US", { timeZone: p.timezone })).getTime();
            var mine = new Date(new Date(now).toLocaleString("en-US")).getTime();
            var diff = Math.round((there - mine) / 36e5 * 2) / 2;
            var sameDay = new Date(there).getDate() === new Date(mine).getDate();
            var text = parts.hour + ":" + parts.minute + " " + parts.dayPeriod + (sameDay ? "" : " on " + parts.weekday);
            return { text: say.worldTime(p.name, text, diff) };
        });
    }
    case "calculate": {
        var v;
        try { v = arith.evaluate(args.expression); } catch (e) { return Promise.resolve({ text: say.failed(e.message) }); }
        return Promise.resolve({ text: say.answer(arith.pretty(args.expression), arith.format(v)), data: { value: v } });
    }
    case "time":
        if (args.what === "until") return Promise.resolve({ text: say.daysUntil(args.name, Math.round((D.startOfDay(args.day) - D.startOfDay(now)) / 864e5), args.unit, args.day, now) });
        if (args.what === "weekday") return Promise.resolve({ text: say.dayOfWeek(args.name, args.day, now) });
        if (args.what === "year") return Promise.resolve({ text: say.year(now) });
        return Promise.resolve({ text: args.what === "date" ? say.date(now) : say.time(now) });
    case "settingStatus": {
        var READ = {
            wifi: function () { return lunaCall(env, "luna://com.webos.service.wifi/getstatus", {}).then(function (r) { return r.status ? r.status !== "serviceDisabled" : null; }); },
            bluetooth: function () { return lunaCall(env, "luna://com.webos.service.bluetooth2/adapter/getStatus", {}).then(function (r) { var a = (r.adapters || [])[0]; return a ? !!a.powered : null; }); },
            airplane: function () { return lunaCall(env, "luna://com.webos.service.connectionmanager/getstatus", {}).then(function (r) { return r.offlineMode ? r.offlineMode === "enabled" : null; }); },
            flashlight: function () { return lunaCall(env, "luna://org.webosports.service.torch/getStatus", {}).then(function (r) { return typeof r.on === "boolean" ? r.on : null; }); },
            location: function () { return lunaCall(env, LOCATION + "getAllLocationHandlers", {}).then(function (r) { return (r.handlers || []).length ? r.handlers.some(function (h) { return h.state; }) : null; }); },
            rotationLock: function () { return lunaCall(env, SYSTEM_SERVICE + "getPreferences", { keys: ["rotationLock"] }).then(function (r) { return typeof r.rotationLock === "boolean" ? r.rotationLock : null; }); },
            rotation: function () { return lunaCall(env, SYSTEM_SERVICE + "getPreferences", { keys: ["rotationLock"] }).then(function (r) { return typeof r.rotationLock === "boolean" ? !r.rotationLock : null; }); },
            dnd: function () { return lunaCall(env, AUDIO + "getInputVolume", { streamType: "pringtones" }).then(function (r) { return typeof r.volume === "number" ? r.volume === 0 : null; }); },
            ringer: function () { return lunaCall(env, AUDIO + "getInputVolume", { streamType: "pringtones" }).then(function (r) { return typeof r.volume === "number" ? r.volume > 0 : null; }); }
        };
        var read = READ[args.setting];
        return (read ? read() : Promise.resolve(null)).catch(function () { return null; }).then(function (on) {
            var out = { text: say.settingIs(args.setting, on) };
            if (on !== null && TOGGLE_RUN[args.setting]) out.actions = [{ label: say.turnItOn(args.setting, !on), run: { command: "toggle", args: { setting: args.setting, state: on ? "off" : "on" } } }];
            return out;
        });
    }
    case "chat":
        return Promise.resolve({ text: say.chat(args.kind || "", env.storage ? (env.storage.get("assistant:chatTurn") || 0) : 0) }).then(function (r) {
            if (env.storage) env.storage.set("assistant:chatTurn", (env.storage.get("assistant:chatTurn") || 0) + 1);
            return r;
        });
    case "search": {
        // The words as asked, without the question's own mark ("Searching
        // the web for “who won the 1998 World Series”.").
        var query = String(args.query || "").trim().replace(/[\s?.!]+$/, "");
        return defaultSearchUrl(env, query).then(function (url) {
            return lunaCall(env, "luna://com.palm.applicationManager/open", { target: url });
        }).then(function () { return { text: say.searching(query) }; });
    }
    case "callBack":
    case "voicemail":
        if (cmd.id === "voicemail" && args.action !== "call") {
            var vm = args.number ? [{ label: say.callVoicemail(), run: { command: "voicemail", args: { action: "call" } } }] : [];
            return Promise.resolve({ text: say.voicemail(args.count, args.waiting), actions: vm });
        }
        return launch(env, "org.webosphoenix.phone", { number: args.number, dial: true }).then(function () {
            return { text: say.calling(cmd.id === "voicemail" ? "voicemail" : args.name || args.number), open: { appId: "org.webosphoenix.phone", params: {}, title: "Phone" } };
        });
    case "readEmail": {
        if (args.list && args.list.length > 1) {
            var box = { appId: EMAIL_APP, params: {}, title: "Email" };
            return Promise.resolve({ text: say.readEmails(args.list.map(function (e) { return { from: e.from ? e.from.name || e.from.addr : "", subject: e.subject || "", at: e.timestamp || 0 }; }), now),
                                     open: box,
                                     attachments: cards(args.list.map(function (e) {
                                         var o = { appId: EMAIL_APP, params: { emailId: e._id }, title: "Email" };
                                         return { title: e.subject || say.noSubject(), subtitle: (e.from ? e.from.name || e.from.addr : "") + " · " + whenShown(env, e.timestamp, null, false), detail: e.summary || textOf(e), open: o };
                                     })) });
        }
        var mail = { appId: EMAIL_APP, params: { emailId: args.emailId }, title: "Email" };
        var fromName = args.from.name || args.from.addr || "someone";
        return Promise.resolve({ text: say.readEmail(fromName, args.subject, args.summary, args.at, now), open: mail,
                                 attachments: cards([{ title: args.subject || "(no subject)", subtitle: fromName + " · " + whenShown(env, args.at, null, false), detail: args.summary, open: mail }]),
                                 actions: [{ label: say.replyTo(fromName), run: { command: "emailReply", args: { who: args.from.addr || fromName, body: "", ask: true } } }] });
    }
    case "emailReply":
        return runInner(find(BUILT_IN, "email"), { who: args.addr, addr: args.addr, name: args.name, subject: args.subject, body: args.body }, env);
    case "findFiles":
        return lunaCall(env, FILES + "search", { query: String(args.query), limit: 20 }).then(function (r) {
            var hits = (r.entries || []).filter(function (e) { return args.kind !== "pdf" || /\.pdf$/i.test(e.name); });
            var filesApp = function (e) { return { appId: FILES_APP, params: { path: e && e.type === "directory" ? e.path : e ? e.path.replace(/\/[^\/]*$/, "") || "/" : "/media/internal" }, title: "Files" }; };
            if (!hits.length) return { text: say.noFiles(args.query), open: filesApp(null) };
            return { text: say.filesFound(args.query, hits.map(function (e) { return e.name; })), open: filesApp(hits[0]),
                     attachments: cards(hits.map(function (e) {
                         return { title: e.name, subtitle: e.path.replace(/\/[^\/]*$/, "").replace(/^\/media\/internal/, "Internal storage") +
                                  (e.type === "directory" ? " · folder" : " · " + say.size(e.size)) + " · " + whenShown(env, e.mtime, null, true), open: filesApp(e) };
                     })) };
        }, function () { return { text: say.noFilesService(), open: { appId: FILES_APP, params: {}, title: "Files" } }; });
    case "travelTime":
        return travel(args, env);
    case "copyText":
        // The clipboard history (org.webosphoenix.clipboard add), as a copy in any app.
        return lunaCall(env, "luna://org.webosphoenix.clipboard/add", { text: String(args.text || ""), source: ASSISTANT_APP }).then(function () {
            return { text: say.copied() };
        });
    case "callLog":
        return Promise.all([phoneCalls(env), people(env)]).then(function (got) {
            var all = got[0], ppl = got[1];
            var who = function (c) { var p = c.type === "outgoing" ? (c.to || [])[0] || {} : c.from || {}; return p.name || nameForPhone(ppl, p.addr) || p.addr || "Unknown"; };
            // "when did Mom call": the last call with them (theirs, or one missed).
            var asked = String(args.who || "").trim();
            if (asked) all = all.filter(function (c) { return matches(who(c), asked) || (/\d/.test(asked) && samePhone(asked, (c.from || {}).addr || "")); });
            var list = args.missed ? all.filter(function (c) { return c.type === "missed" && now - (c.timestamp || 0) < 7 * 86400000; })
                : asked ? all.filter(function (c) { return c.type !== "outgoing"; }).slice(0, 1).concat(all.filter(function (c) { return c.type === "outgoing"; }).slice(0, 1)).slice(0, 1)
                : all.slice(0, 1);
            var addr = function (c) { var p = c.type === "outgoing" ? (c.to || [])[0] || {} : c.from || {}; return p.addr || ""; };
            var phone = { appId: "org.webosphoenix.phone", params: {}, title: "Phone" };
            var shown = list.slice(0, 5).map(function (c) { return { name: who(c), type: c.type, at: c.timestamp || 0 }; });
            var first = list[0];
            var actions = first && addr(first) ? [{ label: say.callName(who(first)), run: { command: "call", args: { who: addr(first), number: addr(first) } } }] : [];
            return { text: args.missed ? say.missedCalls(shown, now) : asked ? say.callsFrom(shown[0] ? shown[0].name : asked.charAt(0).toUpperCase() + asked.slice(1), shown[0] || null, now) : say.lastCall(shown[0] || null, now), open: phone, actions: actions,
                     attachments: cards(shown.map(function (c) { return { title: c.name, subtitle: say.callKind(c.type) + " · " + whenShown(env, c.at, null, false), open: phone }; })) };
        });
    case "replyMessage":
        return runInner(find(BUILT_IN, "text"), args, env);
    case "eventMove": {
        var shown = function (id) {
            var cal = { appId: CALENDAR_APP, params: { showEventDetail: id }, title: "Calendar" };
            return { open: cal, attachments: cards([{ title: args.title, subtitle: whenShown(env, args.newStart, null, args.old.allDay), open: cal }]) };
        };
        if (args.scope === "occurrence") {
            // EditView.js:1170-1185, DatabaseManager updateParentAddChild: the
            // day an exception of the parent, and a child event in its place.
            var ex = args.exdates.concat([D.utcString(args.at)]);
            var child = Object.assign({}, args.record, { parentId: args.id, recurrenceId: D.utcString(args.at), dtstart: args.newStart, dtend: args.newEnd,
                                                          lastModified: now });
            ["_id", "_rev", "rrule", "exdates", "remoteId", "_sync"].forEach(function (k) { delete child[k]; });
            return lunaCall(env, DB + "merge", { objects: [{ _id: args.id, exdates: ex, lastModified: now }] })
                .then(function () { return dbPut(env, [child]); }).then(function (ids) {
                    return Object.assign({ text: say.occurrenceMoved(args.title, args.at, args.newStart, now) }, shown(ids[0]), {
                        undo: { kind: "multi", steps: [{ kind: "merge", objects: [{ _id: args.id, exdates: args.exdates }] }, { kind: "db", ids: ids }],
                                what: say.undoWhat.move(args.title) } });
                });
        }
        return lunaCall(env, DB + "merge", { objects: [{ _id: args.id, dtstart: args.newStart, dtend: args.newEnd, lastModified: now }] }).then(function () {
            return Object.assign({ text: args.scope === "series" ? say.seriesMoved(args.title, args.newStart) : say.eventMoved(args.title, args.newStart, args.old.allDay, now) },
                                 shown(args.id),
                                 { undo: { kind: "merge", objects: [{ _id: args.id, dtstart: args.old.dtstart, dtend: args.old.dtend }], what: say.undoWhat.move(args.title) } });
        });
    }
    case "eventCancel":
        if (args.scope === "occurrence") {
            // DeleteConfirm.js deleteSingle: the day an exception of the parent.
            return lunaCall(env, DB + "merge", { objects: [{ _id: args.id, exdates: args.exdates.concat([D.utcString(args.at)]), lastModified: now }] }).then(function () {
                return { text: say.occurrenceCancelled(args.title, args.at, now), open: { appId: CALENDAR_APP, params: {}, title: "Calendar" },
                         undo: { kind: "merge", objects: [{ _id: args.id, exdates: args.exdates }], what: say.undoWhat.restoreEvent(args.title) } };
            });
        }
        return lunaCall(env, DB + "del", { ids: [args.id] }).then(function () {
            return { text: args.scope === "series" ? say.seriesCancelled(args.title) : say.eventCancelled(args.title), open: { appId: CALENDAR_APP, params: {}, title: "Calendar" },
                     undo: { kind: "put", objects: [args.record], what: say.undoWhat.restoreEvent(args.title) } };
        });
    case "freeTime": {
        var day = args.day !== undefined && args.day !== null ? args.day : D.startOfDay(now);
        return eventsIn(env, day, D.addDays(day, 1)).then(function (evs) {
            var cal = { appId: CALENDAR_APP, params: {}, title: "Calendar" };
            if (args.at) {
                var clash = evs.filter(function (e) { return !e.allDay && e.start <= args.at && e.end > args.at; })[0];
                return { text: say.freeAt(args.at, clash || null, now), open: cal, attachments: clash ? cards([eventCard(env, clash)]) : undefined };
            }
            // Free in the day's waking hours (8 to 20), from now on today.
            var from = Math.max(D.at(day, 8, 0), now), to = D.at(day, 20, 0);
            var slots = from < to ? freeSlots(evs, Math.ceil(from / 900000) * 900000, to) : [];
            return { text: say.freeSlots(slots, args.label || say.dayLabel(day, now), now), open: cal };
        });
    }
    case "noteAppend": {
        // The new line escaped as Memos keeps it, the old text as it is stored
        // (lib/memotext.js kept); undo puts back the stored text it replaced.
        var text2 = memoText.kept(args.oldText).replace(/\s+$/, "") + "\n" + memoText.escape(String(args.text).trim());
        return lunaCall(env, DB + "merge", { objects: [Object.assign({ _id: args.id }, memoText.fields(text2), { modifiedTimestamp: now })] }).then(function () {
            var memo = { appId: MEMOS_APP, params: { memoId: args.id }, title: "Memos" };
            return { text: say.noteAppended(args.title), open: memo,
                     attachments: cards([{ title: args.title, detail: memoText.plain(text2).split("\n").slice(1).join("\n"), open: memo }]),
                     undo: { kind: "merge", objects: [{ _id: args.id, text: args.oldText, title: String(args.oldText).substring(0, 50) }], what: say.undoWhat.memoBack() } };
        });
    }
    case "taskList":
        return dbFind(env, "com.palm.tasklist:1").then(function (lists) {
            var name = String(args.list || "");
            if (!listKey(name)) name = "";
            var l = name ? listNamed(lists, name) : lists.filter(function (x) { return x.isDefault; })[0];
            if (name && !l) return { text: say.noList(name), open: { appId: TASKS_APP, params: {}, title: "Tasks" } };
            return dbFind(env, "com.palm.task:1").then(function (tasks) {
                // "for today": what is due by the end of that day (or of the week).
                var by = args.day === "today" ? D.addDays(D.startOfDay(now), 1) : args.day === "tomorrow" ? D.addDays(D.startOfDay(now), 2)
                    : args.day === "this week" ? D.weekRange(now).to : 0;
                var open = tasks.filter(function (x) { return !x.completed && !x._del && (!l || x.listId === l._id) && (!by || (x.due && x.due < by)); })
                    .sort(function (a, b) { return (a.due || Infinity) - (b.due || Infinity) || (a.createdTime || 0) - (b.createdTime || 0); });
                var named = l && !l.isDefault ? l.name : "", summaries = open.map(function (x) { return x.summary; });
                return { text: by ? say.tasksDue(named, args.day, summaries) : say.tasks(named, summaries), data: { count: open.length },
                         open: { appId: TASKS_APP, params: {}, title: "Tasks" },
                         attachments: cards(open.map(function (x) {
                             return { title: x.summary, subtitle: x.due ? whenShown(env, x.due, null, !!x.allDay) : "", open: { appId: TASKS_APP, params: { taskId: x._id }, title: "Tasks" } };
                         })) };
            });
        });
    case "taskDone":
        return lunaCall(env, DB + "merge", { objects: [{ _id: args.id, completed: true, completedTime: now, modifiedTime: now }] }).then(function () {
            return { text: say.taskDone(args.summary), open: { appId: TASKS_APP, params: { taskId: args.id }, title: "Tasks" },
                     undo: { kind: "merge", objects: [{ _id: args.id, completed: false, completedTime: null }], what: say.undoWhat.taskBack(args.summary) } };
        });
    case "nearby":
        return nearby(args, env);
    case "website": {
        var url = /^https?:\/\//i.test(args.url) ? String(args.url) : "https://" + String(args.url);
        return lunaCall(env, "luna://com.palm.applicationManager/open", { target: url }).then(function () { return { text: say.openingSite(String(args.url).replace(/^https?:\/\//i, "")) }; });
    }
    case "storage":
        return lunaCall(env, SYSTEM_SERVICE + "deviceInfo/query", {}).then(function (r) {
            return { text: say.storage(r.storage_free || "", r.storage_size || ""), open: { appId: SETTINGS_APP, params: { page: "deviceinfo" }, title: "Device Info" } };
        });
    case "appStore":
        return lunaCall(env, "luna://org.webosphoenix.service.packages/search", { query: String(args.query) }).then(function (r) {
            var hits = (r.apps || []).filter(function (a) { return !a.adult; });
            var store = function (a) { return { appId: MARKETPLACE_APP, params: a ? { sourceId: a.sourceId, id: a.id } : {}, title: "Marketplace" }; };
            if (!hits.length) return { text: say.noApps(args.query), open: store(null) };
            var top = hits[0];
            var shown = cards(hits.map(function (a) {
                return { title: a.title, subtitle: [a.developer && a.developer.name, a.installed ? say.installed() : ""].filter(Boolean).join(" · "), detail: a.summary || "", open: store(a) };
            }));
            if (!args.install) return { text: say.appsFound(args.query, hits.map(function (a) { return a.title; })), open: store(top), attachments: shown };
            return launch(env, MARKETPLACE_APP, store(top).params).then(function () {
                return { text: top.installed ? say.alreadyInstalled(top.title) : say.toInstall(top.title), open: store(top), attachments: shown };
            });
        }, function () { return { text: say.noMarketplace(), open: { appId: MARKETPLACE_APP, params: {}, title: "Marketplace" } }; });
    case "help": {
        if (args.topic) {
            var h = env.lang.help ? env.lang.help(args.topic) : null;
            if (!h) return Promise.resolve({ text: say.failed("no such topic") });
            var where = h.topic ? { appId: HELP_APP, params: { topic: "help-" + h.topic }, title: "Help" }
                      : h.id === "assistant" ? { appId: SETTINGS_APP, params: { page: "assistant" }, title: "Assistant Settings" } : null;
            return Promise.resolve({ text: h.answer, open: where || undefined });
        }
        return helpNow(env).then(function (nowList) {
            var groups = [{ type: "examples", title: say.rightNow(), items: nowList.map(function (x) { return { text: x }; }) }]
                .concat(HELP_GROUPS.concat(env.lang.everydayHelp || []).map(function (g) { return { type: "examples", title: g.title, items: g.examples.map(function (x) { return { text: x }; }) }; }));
            return { text: say.helpOverview(), attachments: groups, open: { appId: HELP_APP, params: {}, title: "Help" } };
        });
    }
    case "undo":
        return undo(args.undo, env).then(function () { return { text: say.undone() }; });
    default:
        if (cmd.appId) {
            var params = {};
            if (cmd.launchParam) params[cmd.launchParam] = String(args.text || "");
            return launch(env, cmd.url || cmd.appId, params).then(function () { return { text: cmd.title + (args.text ? ": " + args.text : "") + "." }; });
        }
        return Promise.resolve({ text: say.failed("unknown command") });
    }
}

// ---- Said only when done ------------------------------------------------------------------------
// The owner's banana pudding (9 October 2026): "Saved to Memos", and no
// memo in Memos. A command's answer says what happened, so every db8
// write it made is read back first (com.palm.db get): what it put is
// there with the fields it wrote, what it merged has them, what it deleted
// is gone. Otherwise the answer says it did not happen, and why, with
// what to do instead. (Calls to other services already fail the command
// when they answer returnValue false: lunaCall.)
function run(cmd, args, env) {
    var writes = {}, order = [], luna = env.luna;
    var note = function (op, id, obj) {
        if (!id) return;
        if (!writes[id]) order.push(id);
        writes[id] = { op: op, obj: op === "merge" && writes[id] && writes[id].obj ? Object.assign({}, writes[id].obj, obj) : obj };
    };
    var spy = Object.assign({}, luna, { call: function (uri, p) {
        return Promise.resolve(luna.call(uri, p)).then(function (r) {
            if (r && r.returnValue !== false) {
                if (uri === DB + "put") (r.results || []).forEach(function (x, i) { note("put", x.id, p.objects[i]); });
                else if (uri === DB + "merge") (p.objects || []).forEach(function (o) { note("merge", o._id, o); });
                else if (uri === DB + "del") (p.ids || []).forEach(function (id) { note("del", id, null); });
            }
            return r;
        });
    } });
    return runInner(cmd, args, Object.assign({}, env, { luna: spy })).then(function (out) {
        // None had the words: what they mean, when the index is on (lib/commands-search.js).
        return phoneSearch.augment(cmd, args, env, out);
    }).then(function (out) {
        // The one item the answer shows: what "it" means next (lib/details.js).
        if (out && out.focus === undefined) {
            var f = details.focusOf(out);
            if (f) out.focus = f;
        }
        if (!order.length) return out;
        return Promise.resolve(luna.call(DB + "get", { ids: order })).then(function (r) {
            // A db8 that cannot say (no results at all): nothing to check against.
            if (!r || !Array.isArray(r.results)) return out;
            var got = {};
            r.results.forEach(function (o) { if (o && o._id) got[o._id] = o; });
            var bad = order.filter(function (id) {
                var w = writes[id], o = got[id];
                if (w.op === "del") return !!(o && !o._del);
                if (!o || o._del) return true;
                // The words, numbers and switches it wrote, as written (db8 may
                // drop a null or order an object's keys its own way).
                return Object.keys(w.obj || {}).some(function (k) {
                    var v = w.obj[k];
                    if (k.charAt(0) === "_" || v === null || v === undefined || typeof v === "object") return false;
                    return o[k] !== v;
                });
            });
            if (!bad.length) return out;
            return notDone(cmd, args, env, bad.map(function (id) { return (writes[id].obj && writes[id].obj._kind) || (got[id] && got[id]._kind) || id; }));
        }, function (e) { return notDone(cmd, args, env, [], e && e.message); });
    });
}
// The answer when what a command wrote is not there.
function notDone(cmd, args, env, kinds, why) {
    var say = env.lang.say, app = { "com.palm.note:1": "Memos", "com.palm.calendarevent:1": "Calendar", "com.palm.task:1": "Tasks",
        "com.palm.tasklist:1": "Tasks", "com.palm.clock.alarm:1": "Clock", "com.palm.person:1": "Contacts", "com.palm.contact.palmprofile:1": "Contacts" }[kinds[0]] || "";
    var reason = why || say.notThere();
    var out = { text: say.notSaved(app, reason), failed: true, actions: [] };
    // What to do instead: the words kept (a memo's, a task's) on the clipboard.
    var words = cmd.id === "note" ? args.text : cmd.id === "noteAppend" || cmd.id === "task" || cmd.id === "reminder" ? args.text : "";
    if (words) out.actions.push({ label: say.copyInstead(), run: { command: "copyText", args: { text: String(words) } } });
    var appIds = { Memos: MEMOS_APP, Calendar: CALENDAR_APP, Tasks: TASKS_APP, Clock: CLOCK_APP, Contacts: CONTACTS_APP };
    if (appIds[app]) out.open = { appId: appIds[app], params: {}, title: app };
    return out;
}

function runningTimers(env) {
    var now = env.now();
    return env.storage.keys("assistant:timer:").map(function (k) {
        var t = env.storage.get(k);
        if (!t || t.ends <= now) { env.storage.remove(k); return null; }
        return t;
    }).filter(Boolean).sort(function (a, b) { return a.ends - b.ends; });
}

// Takes back what a command made (its result's undo).
function undo(u, env) {
    if (!u) return Promise.resolve();
    var cancel = function (names) {
        return Promise.all((names || []).map(function (n) { return lunaCall(env, AM + "cancel", { activityName: n }).catch(function () { return null; }); }));
    };
    if (u.kind === "timer") {
        (u.ids || []).forEach(function (id) { env.storage.remove("assistant:timer:" + id); });
        return cancel(u.ids);
    }
    if (u.kind === "alarm") return cancel(u.keys).then(function () { return lunaCall(env, DB + "del", { ids: u.ids }); });
    if (u.kind === "alarmOn") {
        return lunaCall(env, DB + "get", { ids: u.ids }).then(function (r) {
            return Promise.all((r.results || []).map(function (a) {
                return lunaCall(env, DB + "merge", { objects: [{ _id: a._id, enabled: true }] }).then(function () {
                    var at = nextRing(a, env.now());
                    return at ? scheduleAlarm(env, a, new Date(at)) : null;
                });
            }));
        });
    }
    // What a change replaced (merge), or what a deletion took (put back).
    if (u.kind === "merge") return lunaCall(env, DB + "merge", { objects: u.objects || [] });
    if (u.kind === "multi") return (u.steps || []).reduce(function (p, step) { return p.then(function () { return undo(step, env); }); }, Promise.resolve());
    if (u.kind === "put") return lunaCall(env, DB + "put", { objects: (u.objects || []).map(function (o) { var c = Object.assign({}, o); delete c._rev; delete c._del; return c; }) });
    // A system preference as it was, or the Assistant's own setting (lib/commands-settings.js).
    if (u.kind === "prefs") return lunaCall(env, SYSTEM_SERVICE + "setPreferences", u.prefs || {});
    if (u.kind === "settings") return Promise.resolve(env.setSettings(u.settings || {}));
    // The everyday features' own (lib/commands-everyday.js: the home's devices as they were).
    var own = everyday.undo(u, env);
    if (own) return own;
    return cancel(u.activities).then(function () { return lunaCall(env, DB + "del", { ids: u.ids || [] }); });
}

// The everyday features (lib/commands-everyday.js: each area's own file).
var everyday = require("./commands-everyday")({ D: D, lunaCall: lunaCall, dbFind: dbFind, cards: cards, whenShown: whenShown, launch: launch,
                                                TOGGLE_RUN: TOGGLE_RUN, TOGGLE_STATE: TOGGLE_STATE, activityDate: activityDate, localDate: localDate,
                                                personName: personName, findPerson: findPerson, people: people, here: here, getJson: getJson,
                                                blockedReply: blockedReply, addTask: addTask,
                                                prepare: prepare, run: run, find: find, needsConfirm: needsConfirm, BUILT_IN: BUILT_IN });
Array.prototype.push.apply(BUILT_IN, everyday.COMMANDS);

module.exports = {
    everyday: everyday,
    findPeople: findPeople,
    personName: personName,
    dbGet: dbGet,
    BUILT_IN: BUILT_IN,
    HELP_GROUPS: HELP_GROUPS,
    catalogue: catalogue,
    find: find,
    toolName: toolName,
    fromToolName: fromToolName,
    needsConfirm: needsConfirm,
    prepare: prepare,
    fromModel: fromModel,
    run: run,
    contactNames: contactNames,
    activityDate: activityDate,
    memoPosition: memoPosition,
    // For the follow-up questions (lib/followups.js), which change what a
    // command made the way the command made it.
    lunaCall: lunaCall,
    dbFind: dbFind,
    people: people,
    findPerson: findPerson,
    personName: personName,
    emailOf: emailOf,
    taskList: taskList,
    remindTask: remindTask,
    // What Search your phone found, as the conversation shows it (cards, pictures).
    phoneShown: function (env, results) { return phoneSearch.shown(env, results); },
    scheduleAlarm: scheduleAlarm,
    nextRing: nextRing,
    normalizedPhone: normalizedPhone
};
