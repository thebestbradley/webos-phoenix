# Connector registrations: the owner's sheet

What the owner registers with each provider so that the Synergy
connectors' sign-ins work, in the launch order (C1 to C10), with the
exact values the code uses. Audited against the code on 28 November 2026
and again on 30 November 2026 (`origin/main` 0997e55c: after #122, the
token relay and `clients.json` from the image build; #112, iCloud; #115,
Google Drive's choice and Gmail; #148). The background, per provider, is
[DEVELOPER-APPS.md](DEVELOPER-APPS.md); what each connector does is
[SYNERGY-CONNECTORS.md](SYNERGY-CONNECTORS.md) 8. No secret goes in this
file, on the board or in the repository: client ids are public, client
secrets go only into the image's setting file (below) from the owner's
password manager.

## Before any provider

1. **The public domain: `webosphoenix.org`** (OPEN-QUESTIONS Q1; the
   owner, 28 Nov 2026). Google's consent screen, Microsoft's publisher
   verification, Dropbox's production review and Bluesky's client id all
   name its homepage `https://webosphoenix.org/`, privacy policy
   `https://webosphoenix.org/privacy` and terms
   `https://webosphoenix.org/terms` (Phoenix-Web-Services
   `routes/web.php:112-113`). Before the first review, the privacy policy
   needs a section on connected accounts: what each connector reads, that
   it stays on the device, and Google's Limited Use statement (the Google
   API Services User Data Policy).
2. **One Phoenix project account** per provider (Q16, Q17), not a
   personal account. Turn on two-step sign-in on each.
3. **Where the ids go.** Each connector reads one JSON file,
   `/etc/palm/<name>/clients.json`, through `ctx.systemConfig`
   (`apps/shared/connector-kit/src/device.ts:85-88`, `registered.ts:58-59`;
   the drives their own copy, `apps/connectors/drives/service/connector.js:113-114`).
   One JSON file outside the repository holds every connector's public
   ids, and the build writes each `clients.json` from it (Q76, #122):
   `tools/connector-clients.py` checks it (no secrets; `"relay": true`
   instead) and `PHOENIX_CONNECTOR_CLIENTS` in `local.conf` or
   `site.conf` points meta-phoenix's `phoenix-apps` at it
   (`meta-phoenix/recipes-phoenix/phoenix-apps/phoenix-apps_git.bb:91-117`,
   which passes it to `tools/install-rootfs.py --connector-clients`).
   The tool refuses any client secret except Google's installed-app one
   (`tools/connector-clients.py:58-60, 104-107`): a provider whose token
   endpoint asks for its secret goes through Phoenix's token relay.
   - **Image:** set `PHOENIX_CONNECTOR_CLIENTS`; unset, nothing is
     installed and the connectors say "not available in this build".
   - **Simulator:** `tools/connector-clients.py FILE --sim` writes
     `runtime/connector-settings/clients/<name>/clients.json` (git-ignored),
     which the simulator serves at `/etc/palm/<name>/`
     (`runtime/rootfs.json`); or, for one page, in its devtools
     `localStorage.setItem("phoenix:systemConfig:<name>/clients.json", JSON.stringify({...}))`
     (`runtime/phoenix-runtime.js:15511-15514`). Turn on the Sign In card
     first (`__phoenixRuntime.oauthUseCard(true)`): the default
     browser sheet redirects to the simulator's own
     `.../org.webosphoenix.sharesheet/signed-in.html`, which no provider
     registration below names; the card, and every relay sign-in, use the
     device's loopback address (`phoenix-runtime.js:15200-15209, 15379-15380`).
4. **The redirect a device uses** (`services/oauth/device.js:43, 72-73`,
   `loopback.js:31-32`): the OAuth service's loopback listener, `http`,
   host `127.0.0.1` (never `localhost`), path `/oauth/callback`, open
   only while a sign-in waits. Two forms:
   - `http://127.0.0.1/oauth/callback`: an ephemeral port per sign-in
     (`http://127.0.0.1:<port>/oauth/callback`), for providers that
     ignore the port of a loopback redirect. Used by Microsoft, Google,
     OneDrive, Google Drive and Zoom, and by Todoist and LinkedIn unless
     their setting names the fixed port (`kit.oauthSignIn`,
     `registered.ts:132-138`).
   - `http://127.0.0.1:47613/oauth/callback`: the fixed port, for
     providers that match the redirect exactly. Used by Dropbox and Box
     (`drives/service/connector.js:73-82, 498-500`).
   A `redirectUri` in a connector's `clients.json` overrides both, and
   the device listens on that address's port (`device.js:59-63`): that
   is how a provider that matches exactly is given the fixed port
   without a code change (Todoist, LinkedIn below). A sign-in through the
   token relay comes back to the same loopback addresses
   (`services/oauth/oauthservice.js:238-241, 272`), and the relay takes
   no other redirect (Phoenix-Web-Services
   `app/Domain/Account/OAuthTokenRelay.php`: `http://127.0.0.1[:port]/oauth/callback`).
5. **One file can serve two connectors.** Microsoft's registration goes in
   `microsoft/clients.json` (key `microsoft`) and in `drives/clients.json`
   (key `onedrive`); Google's in `google/clients.json` (key `google`) and
   `drives/clients.json` (key `googledrive`). Same client id in both.

## C1. Microsoft (Outlook.com and Microsoft 365: contacts, calendars, To Do; OneDrive)

| | |
| --- | --- |
| Console | https://entra.microsoft.com, Identity, Applications, App registrations |
| App type | Public client (Mobile and desktop applications), PKCE, **no secret** |
| Supported accounts | Any organizational directory and personal Microsoft accounts (the code uses the `common` endpoints, `microsoft/service/lib/msgraph.js:32-33`, `drives/service/lib/graph.js:191-192`) |
| Redirect URI | `http://127.0.0.1/oauth/callback` (Entra ignores the port of a loopback redirect; the path must match) |
| Scopes, Microsoft connector | `offline_access openid profile User.Read Contacts.ReadWrite Calendars.ReadWrite Tasks.ReadWrite` (`msgraph.js:30`), with `prompt=select_account` |
| Scopes, OneDrive | `offline_access User.Read Files.ReadWrite` (`drives/service/lib/graph.js:193`) |
| Gates | None for personal accounts. Work and school accounts: most tenants refuse user consent to a multi-tenant app without a **verified publisher** (a Microsoft AI Cloud Partner Program id and a verified domain); some need their admin's consent anyway |
| Secret | No |

1. Sign in to https://entra.microsoft.com with the Phoenix project account.
2. Identity, Applications, App registrations, **New registration**.
3. Name: `webOS Phoenix`.
4. Supported account types: **Accounts in any organizational directory
   (Any Microsoft Entra ID tenant - Multitenant) and personal Microsoft
   accounts (e.g. Skype, Xbox)**.
5. Redirect URI: leave empty for now. **Register**.
6. Copy the **Application (client) ID** from Overview: this is `clientId`.
7. Authentication, **Add a platform**, **Mobile and desktop
   applications**, custom redirect URI `http://localhost`, Configure
   (the form takes `localhost`; the next step adds `127.0.0.1`).
8. Manifest: in `replyUrlsWithType` add
   `{"url": "http://127.0.0.1/oauth/callback", "type": "InstalledClient"}`,
   then remove the `http://localhost` entry. Save.
9. Authentication, Advanced settings, **Allow public client flows: Yes**.
   Save.
10. API permissions, Add a permission, Microsoft Graph, **Delegated**:
    `User.Read` (there already), `offline_access`, `openid`, `profile`,
    `Contacts.ReadWrite`, `Calendars.ReadWrite`, `Tasks.ReadWrite`,
    `Files.ReadWrite`. Do not grant admin consent (users consent for
    themselves).
11. Branding & properties: name, logo, homepage, terms and privacy
    addresses on Phoenix's domain. Publisher domain: Phoenix's domain
    (verified with the file Entra gives).
12. Later, for work accounts: Branding & properties, **Add MPN ID to
    verify publisher** (needs a Partner Program account).
13. The setting:
    - `microsoft/clients.json`: `{"microsoft": {"clientId": "<Application (client) ID>"}}`
    - `drives/clients.json`: `"onedrive": {"clientId": "<the same id>"}`

Outlook **mail** is not asked for (C8). No scope in this list needs
publisher verification for personal accounts.

## C2. Google Calendar, Contacts and Tasks

| | |
| --- | --- |
| Console | https://console.cloud.google.com |
| App type | OAuth client of type **Desktop app**, PKCE. Its "client secret" is required at the token endpoint but is not secret for installed apps (Google's word) |
| Redirect URI | Nothing to register: Desktop clients accept `http://127.0.0.1:<any port>` |
| Scopes | `openid email profile https://www.googleapis.com/auth/calendar https://www.googleapis.com/auth/contacts https://www.googleapis.com/auth/tasks` (`google/service/lib/google.js:38`), with `access_type=offline` and `prompt=consent select_account` |
| APIs to enable | Google Calendar API, People API, Google Tasks API |
| Gates | All three are **sensitive** scopes: until Google verifies the app, at most 100 users, each shown "Google hasn't verified this app". Verification: verified domain, homepage, privacy policy, a demo video of each scope in use, a written reason per scope. No security assessment (that is for restricted scopes) |
| Secret | Yes, the Desktop client's, in `google/clients.json` on the device (`registered.ts:141`; public, as Google allows, and the one secret `tools/connector-clients.py` takes, `:58-60`) |

1. https://console.cloud.google.com, the project picker, **New project**:
   `webos-phoenix`.
2. APIs & Services, Library: enable **Google Calendar API**, **People
   API**, **Google Tasks API** (and **Google Drive API** for C3).
3. Google Auth Platform (OAuth consent screen), Get started: App name
   `webOS Phoenix`, support email, audience **External**, contact email.
   Create.
4. Branding: logo, homepage `https://webosphoenix.org/`, privacy policy
   `https://webosphoenix.org/privacy`, terms, authorized domain `webosphoenix.org`
   (verify it in Google Search Console with the same account).
5. Data access, Add or remove scopes: `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile`, `https://www.googleapis.com/auth/calendar`,
   `https://www.googleapis.com/auth/contacts`,
   `https://www.googleapis.com/auth/tasks`, and for C3
   `https://www.googleapis.com/auth/drive.file`. Save.
6. Audience: add your own and the testers' Google accounts as **test
   users** (up to 100) while in Testing.
7. Clients, **Create client**, Application type **Desktop app**, name
   `webOS Phoenix`. Create; copy the **Client ID** and the **Client
   secret** (into the password manager).
8. The setting, `google/clients.json`:
   `{"google": {"clientId": "<client id>", "clientSecret": "<client secret>"}}`.
9. When the screens and the privacy policy are final: Audience, **Publish
   app**, then Verification Center, submit (the video shows sign-in,
   Calendar, Contacts and Tasks syncing on a device or the simulator).

## C3. Google Drive

The same project and Desktop client as C2.

| | |
| --- | --- |
| Scopes | `https://www.googleapis.com/auth/drive.file` (default, **non-sensitive**: brand verification only; the sign-in also opens Google's Picker, `trigger_onepick`) and `https://www.googleapis.com/auth/drive` (full Drive, **restricted**) (`drives/service/lib/gdrive.js:592-599`), with `access_type=offline`, `prompt=consent` |
| API | Google Drive API |
| Gates | `drive.file`: none beyond brand verification. `drive`: Google's restricted-scope verification **and a yearly third-party security assessment (CASA)**, paid to the assessor; until passed, at most 100 users |
| Secret | Yes, the same Desktop client secret, in `drives/clients.json` |

**The owner's decision (28 November 2026): both scopes are offered and
the user picks**, `drive.file` now, full Drive as an option. Built (#115):
the sign-in page asks "Files you open with Phoenix" (`drive.file`) or
"All your Drive" (`drive`), the connector takes the choice per sign-in and
the account keeps what Google granted (`drives/service/connector.js:112-128,
477-481`, `drives/accounts/DrivesWizard.js:397-411`). `"scope": "drive"`
in `drives/clients.json` no longer picks the scope: it says Google has
approved Phoenix for the whole drive (`connector.js:123-124`), which only
drops the page's warning that Google may refuse "All your Drive"
(`DrivesWizard.js:403-406`). Until Google has passed the restricted
verification, full Drive works only for the project's test users.

1. In the C2 project, APIs & Services, Library: enable **Google Drive API**.
2. Data access: add `https://www.googleapis.com/auth/drive.file` (C2
   step 5). Add `https://www.googleapis.com/auth/drive` too, but submit
   it for verification separately once the CASA assessment is funded:
   a restricted scope in the submission holds up C2's sensitive-scope
   review until the assessment is done.
3. The setting, `drives/clients.json`:
   `"googledrive": {"clientId": "<C2 client id>", "clientSecret": "<C2 client secret>"}`
   (add `"scope": "drive"` once Google has approved the restricted scope).

## C4. Gmail in Email

**The owner's decision (28 November 2026): an app password now, Google
sign-in (XOAUTH2) after.** Nothing to register for the app password.

- **What exists** (#115). Gmail is its own account type in Email's Add
  Account, as webOS had it: the `com.palm.google` template, mail only,
  validated and synced by the IMAP transport
  (`compat/rootfs/usr/palm/public/accounts/com.palm.google/com.palm.google.json`),
  with Google's servers, `imap.gmail.com:993` SSL and `smtp.gmail.com:465`
  SSL (also the original wizard's,
  `third_party/core-apps/com.palm.app.email/accounts/source/AccountWizard.js:1720-1721`).
  Its sign-in page asks for an app password, says to turn on 2-Step
  Verification and links Google's page, and says what Google's refusals
  mean (`compat/rootfs/usr/palm/applications/com.palm.app.email/accounts/source/phoenix-gmail.js`).
  A device's mail transports are mojomail's (`mojomail-imap`, `-smtp`,
  from LuneOS: `meta-phoenix/recipes-core/packagegroups/packagegroup-webos-extended.bbappend:38-43`),
  which sign in with a password over TLS. The user makes the password at
  https://myaccount.google.com/apppasswords (two-step verification on)
  and types it as the password.
- **Not verified.** The simulator has no mail server (its transports are
  simulated, `runtime/phoenix-runtime.js:5672-5690`; Gmail's servers are
  stand-ins, `:5764`, in `tools/test-email.cjs`), so no test reaches
  Gmail; mojomail against Gmail has not been run on a device image
  (local). The wizard's outbound check covers the `GOOGLE` type too: its
  `_isOutboundValidationRequired` names only `IMAP`, `POP` and Yahoo but
  answers true for every other type (`AccountWizard.js:1268-1277`).
- **XOAUTH2 later.** Scope `https://mail.google.com/` (**restricted**:
  restricted-scope verification and the yearly CASA assessment, as full
  Drive; one assessment can cover both). Code: an `AUTHENTICATE XOAUTH2`
  command in mojomail's IMAP and `AUTH XOAUTH2` in its SMTP (SYNERGY.md
  2.6), the token from the OAuth service, and the account wizard offering
  Sign in with Google (a compat overlay). Mojomail is LuneOS's C++
  (a patch in a `meta-phoenix` bbappend), or a Phoenix Node transport in
  its place: about 2 to 3 weeks either way, device testing included.

## C5. Dropbox

| | |
| --- | --- |
| Console | https://www.dropbox.com/developers/apps |
| App type | Scoped access, **Full Dropbox**; public client with PKCE, **no secret** |
| Redirect URI | `http://127.0.0.1:47613/oauth/callback` (Dropbox matches exactly, port included) |
| Scopes | `account_info.read files.metadata.read files.content.read files.content.write` (`drives/service/lib/dropbox.js:195`), with `token_access_type=offline` |
| Gates | Development status: up to 500 users can link; once 50 have, Dropbox asks for production approval within two weeks. Production review: branding, how the scopes are used |
| Secret | No |

1. https://www.dropbox.com/developers/apps, **Create app**.
2. **Scoped access**, **Full Dropbox**, name `webOS Phoenix` (Dropbox may
   refuse names with its own; a variant is fine). Create app.
3. Settings: copy the **App key**: this is `clientId`. Ignore the App
   secret.
4. Settings, OAuth 2, Redirect URIs: add
   `http://127.0.0.1:47613/oauth/callback`. Allow public clients
   (Implicit Grant & PKCE): **Allow**.
5. Permissions: tick `account_info.read`, `files.metadata.read`,
   `files.content.read`, `files.content.write`. **Submit**.
6. Branding: icon, publisher, website.
7. The setting, `drives/clients.json`: `"dropbox": {"clientId": "<App key>"}`.
8. Before 50 users: Settings, Production status, **Apply for production**.

## C6. Box

| | |
| --- | --- |
| Console | https://app.box.com/developers/console |
| App type | **Custom App**, User Authentication (OAuth 2.0). Box's token endpoint asks for the client secret even with PKCE |
| Redirect URI | `http://127.0.0.1:47613/oauth/callback` (exact match, port included) |
| Scopes | `root_readwrite` ("Read and write all files and folders stored in Box", `drives/service/lib/box.js:261`) |
| Gates | None for personal accounts; an enterprise whose admin turned off unpublished apps must enable it. Listing in the Box Integrations directory is optional |
| Secret | **Yes, on Phoenix's server only:** the token relay (webos-phoenix #122, Phoenix-Web-Services #29) adds it to the token exchange, so no secret ships on a device. codex sets `RELAY_BOX_CLIENT_ID` and `RELAY_BOX_CLIENT_SECRET` on the server |

1. https://app.box.com/developers/console, **Create New App**,
   **Custom App**, **User Authentication (OAuth 2.0)**, name `webOS Phoenix`.
2. Configuration: copy the **Client ID**; the **Client Secret** to the
   password manager.
3. OAuth 2.0 Redirect URIs: `http://127.0.0.1:47613/oauth/callback`.
4. Application Scopes: **Read and write all files and folders stored in Box**.
   Save Changes.
5. The setting, `drives/clients.json`: `"box": {"clientId": "<client id>", "relay": true}`.
   The **Client Secret** goes to codex for the server (never in the file,
   the board or the repository).

## C7. iCloud (contacts, calendars, mail with an app-specific password)

Nothing to register: the user makes an app-specific password at
https://account.apple.com (Sign-In and Security, App-Specific Passwords;
two-factor on).

- **Built** (#112; SYNERGY-CONNECTORS.md 8, "iCloud"). Contacts and
  calendars: the `com.webosphoenix.icloud` template, a preset of the
  CardDAV and CalDAV account (`apps/dav`) with iCloud's two hosts,
  `contacts.icloud.com` and `caldav.icloud.com`
  (`apps/dav/service/lib/presets.js:45-50`), its sign-in page
  (`apps/dav/accounts/IcloudWizard.js`, `icloud.html`) asking for the
  Apple Account's address and an app-specific password, no server field,
  with Apple's link. Tests: `apps/dav` vitest and
  `tools/test-icloud-sync.cjs` against a stand-in of the two hosts.
  Reminders are not reachable (Apple stopped serving them over CalDAV).
- **Missing.** iCloud Mail: Email's wizard has only the old presets,
  `me.com` (`mail.me.com`, `smtp.me.com`) and `mac.com` (`mail.mac.com`,
  `smtp.mac.com`) (`AccountWizard.js:1727-1728`), none for `icloud.com`.
  Needed: presets for `icloud.com`, `me.com`, `mac.com` as
  `imap.mail.me.com:993` SSL and `smtp.mail.me.com:587` STARTTLS (a
  compat overlay, as Gmail's) and a device run of mojomail with it.
  Until then it is an IMAP account with Apple's hosts typed by hand.

## C8. Outlook mail (IMAP and SMTP with XOAUTH2)

Registration: the C1 Entra app, with two more delegated permissions
**on Office 365 Exchange Online** (APIs my organization uses, search
"Office 365 Exchange Online"; for personal accounts the scopes are
requested as `https://outlook.office.com/...`):
`IMAP.AccessAsUser.All`, `SMTP.Send` (with `offline_access`). Same
redirect, no secret.

- **What exists.** Nothing for mail on the Microsoft account
  (`microsoft/service/connector.js:24-28`: no mail scope; Q124). Email's wizard
  sends `hotmail.com`, `live.com`, `msn.com` to `pop3.live.com` with a
  password (`AccountWizard.js:1722-1724`), which Outlook.com refuses
  since basic authentication was turned off (16 September 2024).
- **Missing.** XOAUTH2 in mojomail's IMAP and SMTP (shared with C4),
  presets for `outlook.com`/`hotmail.com`/`live.com` as
  `outlook.office365.com:993` and `smtp-mail.outlook.com:587`, the wizard's
  Sign in with Microsoft, and a token for the Outlook resource: Entra issues
  a token per resource, so the Graph token of C1 cannot be used for IMAP;
  the OAuth service has to redeem the refresh token again with the
  `outlook.office.com` scopes.
- **Size:** about 1 to 2 weeks after C4's XOAUTH2 work (which it
  shares), device testing included. A Graph mail connector instead
  (SYNERGY.md 2.5's long-term choice) is 3 weeks or more.

## C9. Nothing to register (to verify)

| Account | Signs in with | Today |
| --- | --- | --- |
| Todoist | The personal API token (Settings, Integrations, Developer) | Works. Sign In with Todoist, optional, below |
| Bluesky | Handle and app password (direct messages allowed) | Works. Sign In with Bluesky, below |
| Nextcloud, ownCloud, WebDAV | Nextcloud's Login Flow v2, or an app password | Works |
| SFTP | Password or a key made on the device | Works |
| S3 (B2, Wasabi, AWS, MinIO) | Access key and secret | Works |
| XMPP, Matrix, Delta Chat | The user's own server account | Works |

**Todoist's OAuth (optional).** Console
https://app.todoist.com/app/settings/integrations/app-management, Create
a new app. Scope `data:read_write,data:delete`
(`todoist/service/lib/todoist.js:45`). Todoist takes one redirect URL per
app and its token exchange needs the **client secret**, so it signs in
through the token relay, which has Todoist on its list (Phoenix-Web-Services
`app/Domain/Account/OAuthTokenRelay.php:46-50`, `config/services.php`
`relay.todoist`; the connector, `todoist/service/connector.js:64`). The
connector asks for the ephemeral loopback address, which an exact match
refuses: register `http://127.0.0.1:47613/oauth/callback` and put it in
the setting, `todoist/clients.json`:
`{"todoist": {"clientId": "...", "relay": true, "redirectUri": "http://127.0.0.1:47613/oauth/callback"}}`.
The **client secret** goes to codex for the server
(`RELAY_TODOIST_CLIENT_ID`, `RELAY_TODOIST_CLIENT_SECRET`), never in the
file: `tools/connector-clients.py` refuses a `clientSecret` there (the
connector would still take one put on a device by hand). Whether Todoist
takes an `http` loopback address: check in its console. OPEN-QUESTIONS
Q123 (the secret in the image or the relay) still reads as before the
relay: the owner's to close.

**Bluesky's OAuth (optional).** Nothing to register with Bluesky: host
`apps/connectors/bluesky/oauth/client-metadata.json` at
`https://webosphoenix.org/oauth/bluesky/client-metadata.json` (its `client_id`
must be that address; Q120), and `bluesky/clients.json`
`{"bluesky": {"clientId": "<that address>", "redirectUri": "org.webosphoenix:/oauth/bluesky"}}`.
Still not enough: the OAuth service has no `sheet` method (its methods,
`services/oauth/oauthservice.js:140`), which the connector probes
(`bluesky/service/connector.js:79`; Q121), and its loopback listener
cannot receive the custom-scheme redirect: the card must stop at it.

## C10. LinkedIn through the relay; later, Slack and Zoom

All three need the client secret in the token exchange. **Phoenix's
token relay is built** (#122, Phoenix-Web-Services #29;
SYNERGY-CONNECTORS.md 4.1 "The token relay"): the device runs the
sign-in with its own loopback redirect and PKCE, and the OAuth service
(its `relay`, `services/oauth/oauthservice.js:183-202, 264-272`) hands
the code to the account service's `tokenRelay`
(`services/account/accountservice.js:771`), which calls the server's
`POST /v1/oauth-broker/<provider>/exchange` and `/refresh`
(Phoenix-Web-Services `routes/api.php:141-144`); the server adds the
secret at the provider's token endpoint. It takes only Box, LinkedIn and
Todoist (`OAuthTokenRelay.php:46-50`), each secret the server's
configuration (`services.relay.<provider>`, `RELAY_<PROVIDER>_CLIENT_ID`
and `_CLIENT_SECRET`, set by codex). It has no callback of its own: there
is no `/v1/oauth-broker/<provider>/callback` route.

- **LinkedIn**: through the relay now. LinkedIn matches the redirect
  exactly, so register the fixed port and name it in the setting:
  `linkedin/clients.json`
  `{"linkedin": {"clientId": "...", "relay": true, "redirectUri": "http://127.0.0.1:47613/oauth/callback"}}`
  (`linkedin/service/connector.js:52`). A `clientSecret` in the file is
  refused by `tools/connector-clients.py`.
- **Zoom**: not on the relay's list yet (Q122). Zoom takes the secret
  only by HTTP Basic, which neither the OAuth service (it sends the
  secret in the form, `oauthservice.js:316`) nor the relay's list offers;
  `tools/connector-clients.py` refuses a secret in `zoom/clients.json`.
  Register only to reserve the name until Q122 is decided.
- **Slack**: not on the relay's list. Slack takes only an `https`
  redirect, so it needs the broker's own callback on Phoenix's server
  (PLATFORM.md 6.5.4), not built, and its answer puts the user token in
  `authed_user`, which the OAuth service does not read. Register only to
  reserve the name.

| | Slack | Zoom | LinkedIn |
| --- | --- | --- | --- |
| Console | https://api.slack.com/apps, Create New App, From scratch | https://marketplace.zoom.us, Develop, Build App, General App, user-managed | https://www.linkedin.com/developers/apps, Create app (names a LinkedIn Page) |
| Products | OAuth & Permissions; Manage Distribution | - | Sign In with LinkedIn using OpenID Connect; Share on LinkedIn |
| Redirect | The broker's https callback, once built (Slack takes HTTPS only) | To decide with Q122: the device's loopback address if Zoom takes it through the relay | `http://127.0.0.1:47613/oauth/callback` (exact match) |
| Scopes | User token scopes: `channels:history groups:history im:history mpim:history channels:read groups:read im:read mpim:read users:read users:read.email chat:write` (`slack/service/connector.js:49`) | `user:read:user meeting:read:list_meetings meeting:read:meeting meeting:write:meeting` (`zoom/service/connector.js:48`) | `openid profile email w_member_social` (`linkedin/service/connector.js:46`) |
| Gates | Distribution on to sign in outside the developer's workspace; workspace admins may have to approve; the Slack Marketplace review lifts the 2025 history limit (`"marketplace": true` once listed) | Zoom's app review and publishing before users outside the developer's account | The Page admin verifies the app; both products self-serve |
| Secret | Yes, on the server; not on the relay's list (the broker's callback, not built) | Yes, on the server; not on the relay's list (Q122: HTTP Basic) | Yes, on the relay: codex sets `RELAY_LINKEDIN_CLIENT_ID` and `RELAY_LINKEDIN_CLIENT_SECRET` |

## Summary

| | App type | Redirect to register | Secret | Gate before the public |
| --- | --- | --- | --- | --- |
| C1 Microsoft + OneDrive | Entra public client | `http://127.0.0.1/oauth/callback` | No | Publisher verification for work accounts |
| C2 Google PIM | Google Desktop app | none | Yes (not secret) | Sensitive-scope verification, 100 users until |
| C3 Google Drive | the same | none | Yes (the same) | `drive.file` none; `drive` restricted + CASA yearly |
| C4 Gmail | app password now | - | - | XOAUTH2: restricted + CASA |
| C5 Dropbox | Scoped, Full Dropbox, PKCE | `http://127.0.0.1:47613/oauth/callback` | No | Production approval after 50 users |
| C6 Box | Custom App, OAuth 2.0 | `http://127.0.0.1:47613/oauth/callback` | Yes, on the relay (Q78) | None for personal accounts |
| C7 iCloud | app-specific password | - | - | - (mail presets not built) |
| C8 Outlook mail | the C1 app + Exchange scopes | the C1 one | No | As C1 |
| C9 | nothing (Todoist's optional OAuth: the relay, `http://127.0.0.1:47613/oauth/callback`) | - | - | - |
| C10 LinkedIn | confidential | `http://127.0.0.1:47613/oauth/callback` | Yes, on the relay | Page verification |
| C10 Slack, Zoom | confidential | not decided (Slack: the broker's callback, not built; Zoom: Q122) | Yes, on the server; not on the relay's list | Marketplace review; Zoom app review |
