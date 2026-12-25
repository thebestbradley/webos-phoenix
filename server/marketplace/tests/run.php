<?php
// Copyright (c) 2026 webOS Phoenix contributors
// SPDX-License-Identifier: Apache-2.0
//
// The catalog service's tests, against SQLite in a temporary folder:
//
//   php server/marketplace/tests/run.php
//
// Packages are made here with PHP's own tar (PharData) and an ar writer, so
// the .ipk reader is checked against an independent writer; the device's
// side (verifying what is signed here) is in
// apps/marketplace/service/service.test.ts.

declare(strict_types=1);

require __DIR__ . '/../src/bootstrap.php';

use Phoenix\Marketplace\App;

$failures = 0;
function check(bool $ok, string $what): void
{
    global $failures;
    echo ($ok ? 'ok   ' : 'FAIL ') . $what . "\n";
    if (!$ok) {
        $failures++;
    }
}

// PHP's built-in server for a test, ended with this run however it ends: a
// failed check that throws, a fatal error (the shutdown function), or this
// process killed (tools/lib/run-owned.sh ends it once this process is gone;
// test servers left running filled the owner's Mac, 1 December 2026). No
// workers (PHP_CLI_SERVER_WORKERS), which only a process group would end.
function serve(array $args, ?array $env = null)
{
    $env ??= getenv();
    unset($env['PHP_CLI_SERVER_WORKERS']);
    $proc = proc_open(['sh', __DIR__ . '/../../../tools/lib/run-owned.sh', (string) getmypid(), '--', PHP_BINARY, '-S', ...$args],
                      [0 => ['file', '/dev/null', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, null, $env);
    register_shutdown_function(function () use ($proc) {
        if (proc_get_status($proc)['running']) {
            proc_terminate($proc);
        }
    });
    return $proc;
}

$tmp = sys_get_temp_dir() . '/phoenix-marketplace-test-' . bin2hex(random_bytes(4));
mkdir($tmp);
putenv("MARKETPLACE_DATA=$tmp/data");
putenv('MARKETPLACE_DSN');
putenv('MARKETPLACE_BASE_URL=http://127.0.0.1:9999/v1/');
// Pictures copied from the sites (Catalog::mediaCopy) come from here, not the network.
$iconReply = null;
$iconFetched = [];
$app = new App(['media_fetch' => function (string $url, int $max) use (&$iconReply, &$iconFetched) {
    $iconFetched[] = $url;
    return $iconReply;
}] + marketplace_config());
$api = $app->api;
$call = function (string $method, string $path, $body = null, ?string $token = null) use ($api): array {
    return $api->handle($method, $path, is_string($body) ? $body : json_encode($body ?? []), $token ? "Bearer $token" : null);
};

// ---- An .ipk, made with PharData (tar) and a small ar writer ----------------------
function ar(array $members): string
{
    $out = "!<arch>\n";
    foreach ($members as $name => $data) {
        $out .= str_pad($name, 16) . str_pad('0', 12) . str_pad('0', 6) . str_pad('0', 6) . str_pad('100644', 8) . str_pad((string) strlen($data), 10) . "`\n";
        $out .= $data . (strlen($data) % 2 ? "\n" : '');
    }
    return $out;
}
function targz(string $dir, array $files): string
{
    $tar = "$dir.tar";
    @unlink($tar);
    @unlink("$tar.gz");
    $p = new PharData($tar);
    foreach ($files as $path => $data) {
        $p->addFromString($path, $data);
    }
    $p->compress(Phar::GZ);
    $bytes = (string) file_get_contents("$tar.gz");
    unset($p);
    @unlink($tar);
    @unlink("$tar.gz");
    return $bytes;
}
function ipk(string $tmp, string $id, string $version, array $extraData = [], array $extraControl = [], array $info = []): string
{
    static $n = 0;
    $n++;
    $control = targz("$tmp/c$n", ['control' => "Package: $id\nVersion: $version\nArchitecture: all\nDescription: Test\n"] + $extraControl);
    $data = targz("$tmp/d$n", [
        "usr/palm/applications/$id/appinfo.json" => json_encode($info + ['id' => $id, 'version' => $version, 'type' => 'web', 'title' => 'Test App', 'main' => 'index.html']),
        "usr/palm/applications/$id/index.html" => '<h1>Hi</h1>',
    ] + $extraData);
    return ar(['debian-binary' => "2.0\n", 'control.tar.gz' => $control, 'data.tar.gz' => $data]);
}

// ---- Accounts --------------------------------------------------------------------
[$s, $dev] = $call('POST', '/api/accounts', ['name' => 'Dana Dev', 'email' => 'dana@example.com', 'role' => 'developer']);
[$s2, $user] = $call('POST', '/api/accounts', ['name' => 'Uma User', 'email' => 'uma@example.com']);
[$s3] = $call('POST', '/api/accounts', ['name' => 'Eve', 'email' => 'eve@example.com', 'role' => 'admin']);
check($s === 200 && strlen($dev['token']) === 48 && $user['role'] === 'user' && $s3 === 403, 'accounts: developers and users register; nobody registers as admin');
check(!$app->db->one('SELECT id FROM accounts WHERE token_hash = ?', [$dev['token']]), 'only a hash of the token is kept');
$admin = $api->createAccount('Admin', 'admin@example.com', 'admin')['token'];

// ---- Curated web apps, then a first publish ------------------------------------------------
$curated = $app->catalog->seedCurated(dirname(__DIR__) . '/catalog/curated-pwas.json');
check($curated >= 20, "the curated web apps are listed ($curated)");
$pub = $app->catalog->publish();
$index = file_get_contents("$tmp/data/public/v1/index.json");
$sig = base64_decode(trim(file_get_contents("$tmp/data/public/v1/index.json.sig")));
$key = base64_decode(json_decode(file_get_contents("$tmp/data/public/v1/key.json"), true)['key']);
check(sodium_crypto_sign_verify_detached($sig, $index, $key), 'the index is signed with the published key');
$idx = json_decode($index, true);
check($idx['version'] === 1 && $idx['build'] === $pub['build'] && count($idx['apps']) === $curated && strtotime($idx['expires']) > time() + 13 * 86400,
      'version 1, a build number, every listed app, expiring in 14 days');

// ---- Account types (Connections): built in, from catalog/accounts.json ------------------------
$types = array_column($idx['accounts'] ?? [], null, 'templateId');
$drives = ['com.webosphoenix.drive.nextcloud', 'com.webosphoenix.drive.owncloud', 'com.webosphoenix.drive.webdav', 'com.webosphoenix.drive.s3',
           'com.webosphoenix.drive.dropbox', 'com.webosphoenix.drive.onedrive', 'com.webosphoenix.drive.googledrive', 'com.webosphoenix.drive.box',
           'com.webosphoenix.drive.sftp'];
// Phoenix's other connector packages from the catalog (docs/SYNERGY-CONNECTORS.md "Status of the connectors"): template => package.
$ownPackages = ['com.webosphoenix.todoist' => 'org.webosphoenix.todoist', 'com.webosphoenix.bluesky' => 'org.webosphoenix.bluesky',
                'com.webosphoenix.microsoft' => 'org.webosphoenix.microsoft', 'com.webosphoenix.google' => 'org.webosphoenix.google',
                'com.webosphoenix.zoom' => 'org.webosphoenix.zoom', 'com.webosphoenix.linkedin' => 'org.webosphoenix.linkedin',
                'com.webosphoenix.slack' => 'org.webosphoenix.slack'];
check(array_keys($types) === array_merge(['com.webosphoenix.dav', 'com.webosphoenix.icloud', 'com.webosphoenix.fediverse', 'com.webosphoenix.webcal', 'com.palm.othermail'], $drives,
                                         array_keys($ownPackages))
      && $pub['accounts'] === 14 + count($ownPackages) && !isset($types['com.palm.palmprofile']) && !isset($types['com.webosphoenix.xmpp']),
      'the index lists the account types Phoenix connects to (not the HP webOS profile), the drives and Phoenix\'s other connectors among them; Jabber\'s comes from its package (catalog.json)');
$shape = ['templateId', 'title', 'provider', 'icon', 'summary', 'capabilities', 'protocols', 'auth', 'server', 'privacy', 'push', 'status', 'package', 'featured'];
// Built in, but for the connector packages Phoenix comes with (pre-installed, removable: the Fediverse).
$withSignUp = array_merge(array_slice($shape, 0, -1), ['signUp', 'featured']);
check(!array_filter($types, fn ($t) => array_keys($t) !== (isset($t['signUp']) ? $withSignUp : $shape) || array_keys($t['auth']) !== ['type', 'registration']
                                       || array_keys($t['privacy']) !== ['dataGoesTo', 'e2ee', 'phoenixServers']
                                       || $t['package'] !== ($t['package']['builtin'] ? ['id' => $t['package']['id'], 'builtin' => true]
                                                             : (isset($t['package']['preinstalled']) ? ['id' => $t['package']['id'], 'builtin' => false, 'preinstalled' => true]
                                                                : ['id' => $ownPackages[$t['templateId']] ?? 'org.webosphoenix.drives', 'builtin' => false]))),
      '... each with the fields devices read, in order, built in, pre-installed or Phoenix\'s own from the catalog, and nothing else (no iconFrom)');
$nc = $types['com.webosphoenix.drive.nextcloud'];
$box = $types['com.webosphoenix.drive.box'];
check($nc['capabilities'] === [['capability' => 'DOCUMENTS', 'direction' => 'two-way']] && $nc['auth'] === ['type' => 'app-password', 'registration' => 'none']
      && $nc['status'] === 'beta' && $nc['signUp'] === 'https://nextcloud.com/sign-up/'
      && $box['auth'] === ['type' => 'oauth', 'registration' => 'required'] && $box['status'] === 'experimental' && $box['server'] === 'fixed'
      && !array_filter($drives, fn ($d) => $types[$d]['package'] !== ['id' => 'org.webosphoenix.drives', 'builtin' => false] || $types[$d]['privacy']['phoenixServers'] !== 'none'),
      'the drives (DOCUMENTS): Phoenix\'s own package from the catalog, not pre-installed; no registration for WebDAV and S3 (beta), the OAuth ones experimental until registered');
check(array_keys(array_filter($types, fn ($t) => $t['package']['builtin'])) === ['com.webosphoenix.dav', 'com.webosphoenix.icloud', 'com.webosphoenix.webcal', 'com.palm.othermail'],
      '... only the generic logins and the DAV presets are built in (Contacts & Calendars, iCloud, Email)');
$icloud = $types['com.webosphoenix.icloud'];
check($icloud['title'] === 'iCloud' && $icloud['capabilities'] === [['capability' => 'CONTACTS', 'direction' => 'two-way'], ['capability' => 'CALENDAR', 'direction' => 'two-way']]
      && $icloud['auth'] === ['type' => 'app-password', 'registration' => 'none'] && $icloud['server'] === 'fixed' && $icloud['status'] === 'beta'
      && $icloud['package'] === ['id' => 'org.webosphoenix.dav', 'builtin' => true] && $icloud['signUp'] === 'https://account.apple.com'
      && $icloud['privacy']['e2ee'] === false && $icloud['privacy']['phoenixServers'] === 'none' && $icloud['featured'] === true,
      'iCloud: a preset of CardDAV & CalDAV (its fixed hosts), an app-specific password, no registration, beta');
$dav = $types['com.webosphoenix.dav'];
check($dav['title'] === 'CardDAV & CalDAV' && $dav['capabilities'] === [['capability' => 'CONTACTS', 'direction' => 'two-way'], ['capability' => 'CALENDAR', 'direction' => 'two-way']]
      && $dav['auth'] === ['type' => 'app-password', 'registration' => 'none'] && $dav['server'] === 'user'
      && $dav['privacy'] === ['dataGoesTo' => 'the server you enter', 'e2ee' => false, 'phoenixServers' => 'none']
      && $dav['package'] === ['id' => 'org.webosphoenix.dav', 'builtin' => true] && $dav['featured'] === true,
      'CardDAV & CalDAV: its capabilities as the template names them, app password, the server you enter');
$fedi = $types['com.webosphoenix.fediverse'];
check($fedi['title'] === 'Fediverse' && $fedi['auth'] === ['type' => 'oauth', 'registration' => 'none'] && $fedi['server'] === 'discovered'
      && array_column($fedi['capabilities'], 'capability') === ['CONTACTS', 'MESSAGING', 'SOCIAL'] && $fedi['featured'] === true
      && $fedi['package'] === ['id' => 'org.webosphoenix.fediverse', 'builtin' => false, 'preinstalled' => true] && $fedi['privacy']['phoenixServers'] === 'none',
      'Fediverse (phase C2): OAuth with the server found from the handle, a connector package Phoenix comes with (pre-installed), featured');
check($fedi['signUp'] === 'https://joinmastodon.org/servers'
      && !isset($types['com.webosphoenix.dav']['signUp']) && !isset($types['com.webosphoenix.webcal']['signUp']) && !isset($types['com.palm.othermail']['signUp']),
      'sign-up links: the Fediverse\'s servers (and an Apple Account, above); none where the server is your own or no account is needed');
check($types['com.webosphoenix.webcal']['capabilities'] === [['capability' => 'CALENDAR', 'direction' => 'read-only']]
      && $types['com.palm.othermail']['capabilities'][0]['capability'] === 'MAIL',
      'the Subscribed Calendar reads only; mail is MAIL');
// Every template the list names exists, with those capabilities.
$templateFiles = ['com.webosphoenix.dav' => 'apps/dav/public/accounts/com.webosphoenix.dav/com.webosphoenix.dav.json',
                  'com.webosphoenix.icloud' => 'apps/dav/public/accounts/com.webosphoenix.icloud/com.webosphoenix.icloud.json',
                  'com.webosphoenix.webcal' => 'apps/dav/public/accounts/com.webosphoenix.webcal/com.webosphoenix.webcal.json',
                  'com.palm.othermail' => 'third_party/app-services/mojomail/imap/files/usr/palm/public/accounts/com.palm.othermail/com.palm.othermail.json'];
$mismatch = [];
foreach ($templateFiles as $tid => $f) {
    $t = json_decode((string) @file_get_contents(dirname(__DIR__, 3) . "/$f"), true);
    $t = isset($t[0]) ? $t[0] : $t;
    if (($t['templateId'] ?? null) !== $tid
        || array_column($t['capabilityProviders'] ?? [], 'capability') !== array_column($types[$tid]['capabilities'], 'capability')) {
        $mismatch[] = $tid;
    }
}
check(!$mismatch, 'each account type matches its template\'s id and capabilities (' . implode(' ', $mismatch) . ')');
$iconFile = "$tmp/data/public/v1/icons/accounts/com.webosphoenix.dav.png";
check($dav['icon'] === 'http://127.0.0.1:9999/v1/icons/accounts/com.webosphoenix.dav.png' && is_file($iconFile)
      && hash_file('sha256', $iconFile) === hash_file('sha256', dirname(__DIR__, 3) . '/apps/dav/public/accounts/com.webosphoenix.dav/images/dav-48x48@2x.png'),
      'an account type\'s icon is the template\'s own, published with the catalog');
// Bad entries: the publish stops, and the index stays as it was.
$good = json_decode(file_get_contents(dirname(__DIR__) . '/catalog/accounts.json'), true);
$badApp = new App(['accounts' => "$tmp/accounts-bad.json"] + marketplace_config());
$badEntries = [
    'no title' => fn ($e) => array_diff_key($e, ['title' => 1]),
    'unknown auth' => fn ($e) => ['auth' => ['type' => 'magic', 'registration' => 'none']] + $e,
    'unknown server' => fn ($e) => ['server' => 'anywhere'] + $e,
    'e2ee not a boolean' => fn ($e) => ['privacy' => ['dataGoesTo' => 'x', 'e2ee' => 'no', 'phoenixServers' => 'none']] + $e,
    'unknown status' => fn ($e) => ['status' => 'done'] + $e,
    'lower-case capability' => fn ($e) => ['capabilities' => [['capability' => 'contacts']]] + $e,
    'unknown direction' => fn ($e) => ['capabilities' => [['capability' => 'CONTACTS', 'direction' => 'sideways']]] + $e,
    'no capabilities' => fn ($e) => ['capabilities' => []] + $e,
    'a connector package' => fn ($e) => ['package' => ['id' => 'com.example.connector', 'builtin' => false]] + $e,
    'pre-installed and built in' => fn ($e) => ['package' => ['id' => 'com.example.connector', 'builtin' => true, 'preinstalled' => true]] + $e,
    'pre-installed not a boolean' => fn ($e) => ['package' => ['id' => 'com.example.connector', 'builtin' => false, 'preinstalled' => 'yes']] + $e,
    'an unknown field' => fn ($e) => $e + ['secret' => 1],
    'an icon outside icons/accounts' => fn ($e) => ['icon' => '../index.json'] + $e,
    'an icon from outside the checkout' => fn ($e) => ['iconFrom' => '../../etc/passwd'] + $e,
    'an icon that is not a PNG' => fn ($e) => ['iconFrom' => 'server/marketplace/catalog/accounts.json'] + $e,
    'a sign-up link that is not https' => fn ($e) => ['signUp' => 'http://example.com/join'] + $e,
    'a sign-up link that is a script' => fn ($e) => ['signUp' => 'javascript:alert(1)'] + $e,
];
$before = file_get_contents("$tmp/data/public/v1/index.json");
$notRefused = [];
foreach ($badEntries as $what => $mutate) {
    $list = $good;
    $list['accounts'][0] = $mutate($list['accounts'][0]);
    file_put_contents("$tmp/accounts-bad.json", json_encode($list));
    try {
        $badApp->catalog->publish();
        $notRefused[] = $what;
    } catch (Phoenix\Marketplace\CheckFailed $e) {
        if (!str_starts_with($e->getMessage(), 'account type com.webosphoenix.dav: ')) {
            $notRefused[] = "$what ({$e->getMessage()})";
        }
    }
}
$list = $good;
$list['accounts'][] = $good['accounts'][0];
file_put_contents("$tmp/accounts-bad.json", json_encode($list));
try {
    $badApp->catalog->publish();
    $notRefused[] = 'twice';
} catch (Phoenix\Marketplace\CheckFailed $e) {
}
check(!$notRefused && file_get_contents("$tmp/data/public/v1/index.json") === $before,
      'bad account types are refused, naming the entry, and the published index stays as it was (' . implode('; ', $notRefused) . ')');

$x = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'org.webosphoenix.pwa.x'))[0] ?? null;
check($x && $x['kind'] === 'pwa' && str_starts_with($x['pwa']['manifest'], 'https://x.com/') && $x['pwa']['origin'] === 'https://x.com',
      'a curated web app: its manifest and origin');
$xName = basename((string) $x['icon']);
check(!isset($x['iconGenerated']) && str_starts_with($x['icon'], 'http://127.0.0.1:9999/v1/icons/copy/org.webosphoenix.pwa.x-'),
      '... with its own icon, served by the catalog (a copy of the site\'s)');
// The copy: fetched from the site the first time, kept; served as the image it is.
$png = "\x89PNG\r\n\x1a\n" . str_repeat("\0", 24);
$iconReply = $png;
$c1 = $app->catalog->mediaCopy('icon', $xName);
$c2 = $app->catalog->mediaCopy('icon', $xName);
check($c1 === ['image/png', $png, true] && $c2 === $c1 && count($iconFetched) === 1
      && $iconFetched[0] === $app->catalog->app('org.webosphoenix.pwa.x')['icon'] && is_file("$tmp/data/public/v1/icons/copy/$xName.png"),
      'an icon copy is fetched from the site once and kept');
// A site that answers with something else: the initials stand in, not kept, and the site is not asked again at once.
$mName = basename((string) (array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'org.webosphoenix.pwa.mastodon'))[0]['icon'] ?? ''));
$iconReply = '<html>not an image</html>';
$m1 = $app->catalog->mediaCopy('icon', $mName);
$m2 = $app->catalog->mediaCopy('icon', $mName);
check($m1[0] === 'image/svg+xml' && str_contains($m1[1], '>M</text>') && $m1[2] === false && $m2 === $m1 && count($iconFetched) === 2,
      'an icon the site does not give: the initials meanwhile, tried again later');
check($app->catalog->mediaCopy('icon', 'org.webosphoenix.pwa.x-000000000000') === null && $app->catalog->mediaCopy('icon', '../index.json') === null
      && $app->catalog->mediaCopy('icon', 'com.example.none-' . substr(sha1('x'), 0, 12)) === null, 'only the copies the index names');
check(Phoenix\Marketplace\Catalog::imageType("GIF89a...") === 'gif' && Phoenix\Marketplace\Catalog::imageType('<svg onload="x">') === null,
      'icons are images by their own bytes; no SVG from a site');
// A good manifest whose icons are all broken (the probe's iconGenerated): listed, with an icon made here.
foreach (['org.webosphoenix.pwa.groundnews' => 'GN', 'org.webosphoenix.pwa.nytgames' => 'NYT', 'org.webosphoenix.pwa.formula1' => 'F1'] as $gid => $letters) {
    $g = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === $gid))[0] ?? null;
    $file = "$tmp/data/public/v1/icons/$gid.svg";
    $svg = is_file($file) ? file_get_contents($file) : '';
    check($g && ($g['iconGenerated'] ?? false) === true && $g['icon'] === "http://127.0.0.1:9999/v1/icons/$gid.svg"
          && str_contains($svg, ">$letters</text>") && str_starts_with($svg, '<svg ') && !str_contains($svg, '<script'),
          "$gid: listed with a generated icon ($letters), published with the catalog");
}
$light = Phoenix\Marketplace\Catalog::generatedIcon('ab', '#ffeb3b');
$dark = Phoenix\Marketplace\Catalog::generatedIcon('', '#000000', 'Wordle <&>');
$bad = Phoenix\Marketplace\Catalog::generatedIcon('x"><script>', 'red');
check(str_contains($light, '>AB</text>') && str_contains($light, 'fill="#1a1a1a"') && str_contains($dark, '>W</text>')
      && str_contains($dark, 'fill="#ffffff"') && !str_contains($bad, '<script') && str_contains($bad, 'fill="#37474f"'),
      'a generated icon: up to three letters, dark on a light colour, escaped, a default colour');

// A site that publishes no web app manifest (Slack): listed with the one Phoenix wrote for it
// (curated-sites.json "webManifest"), published with the catalog, its SHA-256 in the signed index.
$sl = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'org.webosphoenix.pwa.slack'))[0] ?? null;
$slFile = $sl ? "$tmp/data/public/v1/manifests/" . basename($sl['pwa']['manifest']) : '';
$slM = is_file($slFile) ? json_decode(file_get_contents($slFile), true) : null;
check($sl && preg_match('#^http://127\.0\.0\.1:9999/v1/manifests/org\.webosphoenix\.pwa\.slack-[0-9a-f]{16}\.webmanifest$#', $sl['pwa']['manifest'])
      && $sl['pwa']['origin'] === 'https://app.slack.com' && ($sl['pwa']['sha256'] ?? '') === hash_file('sha256', $slFile)
      && $sl['homepage'] === 'https://app.slack.com/' && $sl['title'] === 'Slack',
      'a site with no manifest of its own (Slack): listed with the one Phoenix wrote, served by the catalog, its SHA-256 in the signed index');
check($slM && $slM['name'] === 'Slack' && $slM['start_url'] === 'https://app.slack.com/client' && $slM['scope'] === 'https://app.slack.com/'
      && $slM['display'] === 'standalone' && $slM['icons']
      && !array_filter($slM['icons'], fn ($i) => !str_starts_with($i['src'], 'https://app.slack.com/')),
      '... what a device needs from it: a name, its start page and scope on the site, the site\'s own icons at their addresses there');
check(str_starts_with($sl['icon'], 'http://127.0.0.1:9999/v1/icons/copy/org.webosphoenix.pwa.slack-') && !isset($sl['iconGenerated'])
      && !isset($x['pwa']['sha256']),
      '... its listing icon a copy of the site\'s; a site\'s own manifest has no SHA-256 (the site changes it)');
// Changes to such a manifest, and one that is not the site's.
$written = ['id' => 'org.webosphoenix.pwa.harbourchat', 'title' => 'Harbour Chat', 'developer' => 'Harbour Co', 'categories' => ['Communication'],
            'featured' => false, 'summary' => 'Chat on the quay.', 'manifestBy' => 'phoenix', 'origin' => 'https://chat.harbour.example',
            'icon' => 'https://chat.harbour.example/favicon.ico', 'manifestName' => 'Harbour Chat',
            'webManifest' => ['name' => 'Harbour Chat', 'start_url' => 'https://chat.harbour.example/app', 'scope' => 'https://chat.harbour.example/',
                              'display' => 'standalone',
                              'icons' => [['src' => 'https://chat.harbour.example/favicon.ico', 'sizes' => '256x256', 'type' => 'image/x-icon']]]];
$elsewhere = ['id' => 'org.webosphoenix.pwa.elsewhere', 'webManifest' => ['start_url' => 'https://evil.example/']] + $written;
$elsewhere['webManifest'] += $written['webManifest'];
file_put_contents("$tmp/written.json", json_encode(['apps' => [$written, $elsewhere]]));
$seeded = $app->catalog->seedCurated("$tmp/written.json");
$app->catalog->publish();
$entry = fn (string $id) => array_values(array_filter(json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true)['apps'],
                                                      fn ($a) => $a['id'] === $id))[0] ?? null;
$h1 = $entry('org.webosphoenix.pwa.harbourchat');
check($seeded === 1 && $h1 && !$entry('org.webosphoenix.pwa.elsewhere') && !$app->catalog->app('org.webosphoenix.pwa.elsewhere'),
      'a manifest Phoenix wrote whose start page is not on the site is not listed');
$f1 = "$tmp/data/public/v1/manifests/" . basename($h1['pwa']['manifest']);
check(preg_match('#^http://127\.0\.0\.1:9999/v1/manifests/org\.webosphoenix\.pwa\.harbourchat-[0-9a-f]{16}\.webmanifest$#', $h1['pwa']['manifest'])
      && $h1['pwa']['origin'] === 'https://chat.harbour.example' && ($h1['pwa']['sha256'] ?? '') === hash_file('sha256', $f1)
      && json_decode(file_get_contents($f1), true) === $written['webManifest'],
      '... one that is: listed, its manifest served by the catalog as written, its SHA-256 in the signed index');
$written['webManifest']['display'] = 'fullscreen';
file_put_contents("$tmp/written.json", json_encode(['apps' => [$written]]));
$app->catalog->seedCurated("$tmp/written.json");
$app->catalog->publish();
$h2 = $entry('org.webosphoenix.pwa.harbourchat');
$f2 = "$tmp/data/public/v1/manifests/" . basename($h2['pwa']['manifest']);
check($f2 !== $f1 && is_file($f1) && is_file($f2) && $h2['pwa']['sha256'] === hash_file('sha256', $f2)
      && json_decode(file_get_contents($f2), true)['display'] === 'fullscreen',
      '... a changed one is a new file, named by its contents; the one older indexes name stays');
touch($f1, time() - 15 * 86400);
$app->catalog->publish();
check(!is_file($f1) && is_file($f2), '... until every index that may have named it has expired');
unlink($f2);
$app->catalog->publish();
$gonePub = !$entry('org.webosphoenix.pwa.harbourchat');
$app->catalog->seedCurated("$tmp/written.json");
$pub = $app->catalog->publish();   // the build the review below follows
check($gonePub && $entry('org.webosphoenix.pwa.harbourchat') && is_file($f2),
      '... one missing from the published files is not listed (nothing to sign) until the next seed writes it again');

// ---- A developer's package ------------------------------------------------------------------
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '1.0.0'));
check($s === 401, 'uploading needs an account');
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '1.0.0'), $user['token']);
check($s === 403, '... a developer account');
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '1.0.0'), $dev['token']);
check($s === 200 && $r['release']['state'] === 'pending' && $r['app']['status'] === 'pending', 'a package passes the checks and waits for review');
$rid = (int) $r['release']['id'];
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '1.0.0'), $dev['token']);
check($s === 400 && str_contains($r['error'], 'uploaded already'), 'the same version twice is refused');
$bad = [
    ['scripts', ipk($tmp, 'com.example.a', '1.0', [], ['postinst' => "#!/bin/sh\nrm -rf /\n"]), 'maintainer script'],
    ['outside', ipk($tmp, 'com.example.b', '1.0', ['etc/evil.conf' => 'x']), 'outside its app'],
    ['native', ipk($tmp, 'com.example.c', '1.0', [], [], ['type' => 'pdk']), 'Only web apps'],
    ['our ids', ipk($tmp, 'org.webosphoenix.fake', '1.0'), 'Phoenix'],
    ['not a package', '<html>no</html>', 'Not an .ipk'],
    // A service makes it a connector, which must pass the connector rules (below).
    ['a connector that fails the rules', ipk($tmp, 'com.example.d', '1.0', ['usr/palm/applications/com.example.d/service/package.json' => '{}']),
     "the Marketplace's checks"],
];
foreach ($bad as [$what, $bytes, $why]) {
    [$s, $r] = $call('POST', '/api/apps/packages', $bytes, $dev['token']);
    check($s === 400 && str_contains($r['error'], $why), "refused: $what ($r[error])");
}

// ---- Connector packages: the profile checks (Connector.php) ------------------------------------
// The same cases as the connector kit's `phoenix-connector validate`
// (apps/shared/connector-kit/src/kit.test.ts), so both say the same.
$cases = json_decode((string) file_get_contents(__DIR__ . '/connector-cases.json'), true);
$caseFiles = function (array $base, array $set): array {
    $out = [];
    foreach (array_merge($base, $set) as $p => $v) {
        if ($v === null) {
            continue;
        }
        $out[$p] = is_string($v) ? (str_starts_with($v, 'BIN:') ? hex2bin(substr($v, 4)) : $v) : json_encode($v);
    }
    return $out;
};
$codes = fn (array $errors): array => array_values(array_unique(array_map(fn ($e) => explode(' ', $e)[0], $errors)));
foreach ($cases['cases'] as $c) {
    $r = \Phoenix\Marketplace\Connector::check($caseFiles($cases['base'], $c['set']), $c['namespaces'] ?? []);
    $got = $codes($r['errors']);
    sort($got);
    $want = $c['expect'];
    sort($want);
    check($got === $want, "connector check: {$c['name']}" . ($got === $want ? '' : ' (got ' . implode(', ', $got) . ': ' . implode('; ', $r['errors']) . ')'));
}
$connectorFiles = [];
foreach ($caseFiles($cases['base'], []) as $p => $v) {
    $connectorFiles["usr/palm/applications/org.example.foo/$p"] = $v;
}
$good = ipk($tmp, 'org.example.foo', '1.0.0', $connectorFiles, [], ['requiredPermissions' => []]);
$r = \Phoenix\Marketplace\Connector::checkIpk($good);
check($r['errors'] === [] && $r['service'] === 'org.example.service.foo' && $r['templates'] === ['org.example.foo'],
      'connector .ipk: a good one passes (' . implode('; ', $r['errors']) . ')');
$r = \Phoenix\Marketplace\Connector::checkIpk(ipk($tmp, 'org.example.foo', '1.0.0', $connectorFiles + ['etc/evil.conf' => 'x'], ['postinst' => "#!/bin/sh\n"], ['requiredPermissions' => []]));
check($codes($r['errors']) === ['C13'] && count($r['errors']) === 2, 'connector .ipk: scripts and files outside the app are refused');
$r = \Phoenix\Marketplace\Connector::checkIpk(ipk($tmp, 'org.example.foo', '2.0.0', $connectorFiles, [], ['version' => '1.0.0', 'requiredPermissions' => []]));
check(in_array('C13 appinfo.json and the control file must give the same version', $r['errors'], true), 'connector .ipk: control and appinfo.json agree');
[$s] = $call('GET', '/api/apps/com.example.notes');
check($s === 404, 'a pending app is not public');

// ---- Review -----------------------------------------------------------------------------------
[$s] = $call('POST', "/api/admin/releases/$rid/approve", [], $dev['token']);
check($s === 403, 'only admins decide');
[$s, $r] = $call('GET', '/api/admin/queue', null, $admin);
check($s === 200 && count($r['releases']) === 1, 'the queue has the release');
[$s, $r] = $call('POST', "/api/admin/releases/$rid/approve", [], $admin);
check($s === 200 && $r['release']['state'] === 'approved' && $r['publish']['build'] === $pub['build'] + 1, 'approving publishes a new build');
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$notes = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'com.example.notes'))[0] ?? null;
$file = "$tmp/data/public/v1/packages/com.example.notes_1.0.0_all.ipk";
check($notes && $notes['kind'] === 'ipk' && $notes['release']['url'] === 'http://127.0.0.1:9999/v1/packages/com.example.notes_1.0.0_all.ipk'
      && is_file($file) && $notes['release']['sha256'] === hash_file('sha256', $file) && $notes['release']['size'] === filesize($file),
      'the approved package is published with its size and SHA-256');
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '1.1.0'), $dev['token']);
$rid2 = (int) $r['release']['id'];
[$s, $r] = $call('POST', "/api/admin/releases/$rid2/reject", ['notes' => 'crashes on start'], $admin);
check($r['release']['state'] === 'rejected' && $r['release']['notes'] === 'crashes on start', 'a rejected update keeps the old one listed');
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$notes = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'com.example.notes'))[0] ?? null;
check($notes['version'] === '1.0.0', '... at 1.0.0');
[$s, $other] = $call('POST', '/api/accounts', ['name' => 'Mallory', 'email' => 'm@example.com', 'role' => 'developer']);
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'com.example.notes', '2.0.0'), $other['token']);
check($s === 400 && str_contains($r['error'], 'another developer'), 'nobody else can upload to an app');

// ---- Update logs (changelog.json beside appinfo.json; docs/APP-STORE.md "Update logs") ---------------
// The rules: the same cases as phoenix-default-apps' validator (a copy of its
// tools/changelog-cases.json: {cases: [{name, changelog, version?, error: null | the first
// problem's message}]}), each with the same first message.
$cases = json_decode((string) file_get_contents(__DIR__ . '/changelog-cases.json'))->cases ?? [];
$wrong = [];
foreach ($cases as $c) {
    $p = Phoenix\Marketplace\Changelog::problems($c->changelog, $c->version ?? null);
    if (($p[0] ?? null) !== $c->error) {
        $wrong[] = "$c->name: " . ($p[0] ?? 'accepted');
    }
}
check(count($cases) >= 50 && !$wrong, 'the update log rules: ' . count($cases) . ' cases shared with phoenix-default-apps'
      . ($wrong ? ' (' . implode('; ', $wrong) . ')' : ''));
$sysNotes = json_decode('{"format": 1, "versions": [{"version": "1.0.0", "date": "2026-10-14", "rebuild": true, "summary": "Cards.", "new": ["Cards."]}]}');
check(Phoenix\Marketplace\Changelog::problems($sysNotes, '1.0.0', true) === ["versions[0].rebuild: the system's release notes have no rebuild"]
      && Phoenix\Marketplace\Changelog::problems($sysNotes, '1.0.0') === [],
      "the system's release notes are the same format, without rebuild");
$tasksLog = ['format' => 1, 'unreleased' => ['new' => ['Subtasks under any task.']], 'versions' => [
    ['version' => '2.1.0', 'date' => '2026-11-02', 'summary' => 'Reminders for tasks with a due time.',
     'new' => ['Set a reminder on any task with a due time.'], 'improved' => ['Lists with hundreds of tasks scroll smoothly.'],
     'fixed' => ['A task moved to another list no longer shows in both.'], 'known' => []],
    ['version' => '2.0.0', 'date' => '2026-10-12', 'rebuild' => true, 'replaces' => 'Tasks 1.0 (webOS 3.0.5)',
     'summary' => 'Tasks, rebuilt for webOS Phoenix.', 'new' => ['Lists sync with your calendar accounts.'], 'fixed' => ['Dates no longer shift a day.']]]];
$tasksPkg = fn (string $version, $log) => ipk($tmp, 'com.example.tasks', $version,
                                             ['usr/palm/applications/com.example.tasks/changelog.json' => is_string($log) ? $log : json_encode($log)]);
[$s, $r] = $call('POST', '/api/apps/packages', $tasksPkg('2.2.0', $tasksLog), $dev['token']);
check($s === 400 && $r['error'] === 'changelog.json: versions[0].version: 2.1.0 does not match the version 2.2.0',
      'a package whose log does not start at its own version is refused, with the validator\'s message');
[$s, $r] = $call('POST', '/api/apps/packages', $tasksPkg('2.1.0', '{"format": 1,'), $dev['token']);
[$s2, $r2] = $call('POST', '/api/apps/packages', $tasksPkg('2.1.0', ['versions' => [['new' => ['**Bold**']] + $tasksLog['versions'][0]]] + $tasksLog), $dev['token']);
check($s === 400 && $r['error'] === 'changelog.json is not valid JSON' && $s2 === 400 && $r2['error'] === 'changelog.json: versions[0].new[0]: has Markdown',
      '... and so is a malformed one');
check(Phoenix\Marketplace\Ipk::check(ipk($tmp, 'com.example.nolog', '1.0.0'))['changelog'] === null, '... a log is optional');
[$s, $r] = $call('POST', '/api/apps/packages', $tasksPkg('2.1.0', $tasksLog), $dev['token']);
$trid = (int) ($r['release']['id'] ?? 0);
$stored = json_decode((string) $app->db->one('SELECT changelog FROM releases WHERE id = ?', [$trid])['changelog'], true);
check($s === 200 && $stored['versions'][0]['version'] === '2.1.0' && !isset($stored['unreleased']), 'the log is kept with the release, without "unreleased"');
[$s, $r] = $call('GET', '/api/apps/com.example.tasks');
check($s === 404, '... and nothing of it is served before the release is approved');
$call('POST', "/api/admin/releases/$trid/approve", [], $admin);
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$tasks = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'com.example.tasks'))[0] ?? [];
$whatsNew = ['version' => '2.1.0', 'date' => '2026-11-02', 'summary' => 'Reminders for tasks with a due time.',
             'new' => ['Set a reminder on any task with a due time.'], 'improved' => ['Lists with hundreds of tasks scroll smoothly.'],
             'fixed' => ['A task moved to another list no longer shows in both.'], 'known' => []];
$history = [$whatsNew, ['version' => '2.0.0', 'date' => '2026-10-12', 'summary' => 'Tasks, rebuilt for webOS Phoenix.',
                        'new' => ['Lists sync with your calendar accounts.'], 'improved' => [], 'fixed' => ['Dates no longer shift a day.'], 'known' => [],
                        'rebuild' => true, 'replaces' => 'Tasks 1.0 (webOS 3.0.5)']];
check(($tasks['whatsNew'] ?? null) === $whatsNew && !isset($tasks['versionHistory']),
      'the index carries the listed version\'s whatsNew {version, date, summary, new, improved, fixed, known}, not the history');
$detailFile = "$tmp/data/public/v1/apps/" . basename((string) parse_url($tasks['detail']['url'] ?? '', PHP_URL_PATH));
$detail = json_decode((string) @file_get_contents($detailFile), true);
check(str_starts_with($tasks['detail']['url'] ?? '', 'http://127.0.0.1:9999/v1/apps/com.example.tasks-') && is_file($detailFile)
      && hash_file('sha256', $detailFile) === $tasks['detail']['sha256'] && $detail === ['id' => 'com.example.tasks', 'version' => '2.1.0', 'versionHistory' => $history],
      '... and names its detail (apps/<id>-<hash>.json, every version) with its SHA-256, signed with the index');
[$s, $r] = $call('GET', '/api/apps/com.example.tasks');
check($s === 200 && $r['app']['whatsNew'] === $whatsNew && $r['app']['versionHistory'] === $history,
      'GET /api/apps/{id}: whatsNew and versionHistory, newest first, the rebuild saying what it replaces');
[$s, $r] = $call('GET', '/api/apps');
$listedTasks = array_values(array_filter($r['apps'], fn ($a) => $a['id'] === 'com.example.tasks'))[0] ?? [];
check(($listedTasks['whatsNew'] ?? null) === $whatsNew && !isset($listedTasks['versionHistory']), 'GET /api/apps: whatsNew, the history only in the detail');
check(!str_contains(file_get_contents("$tmp/data/public/v1/index.json") . file_get_contents($detailFile), 'Subtasks'),
      'what the log keeps for the next version is never published');
check(!isset($notes['whatsNew']) && !isset($notes['detail']) && !isset($notes['releaseNotesUrl']), 'an app without a log has neither');
// A new release: a new detail; the old one stays while an index that names it may be read.
$tasksLog2 = $tasksLog;
array_unshift($tasksLog2['versions'], ['version' => '2.1.1', 'date' => '2026-11-09', 'summary' => 'Fixes for reminders.',
                                       'fixed' => ['A reminder set for midnight goes off on the right day.']]);
[$s, $r] = $call('POST', '/api/apps/packages', $tasksPkg('2.1.1', $tasksLog2), $dev['token']);
$call('POST', "/api/admin/releases/{$r['release']['id']}/approve", [], $admin);
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$tasks2 = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'com.example.tasks'))[0] ?? [];
check($tasks2['whatsNew']['version'] === '2.1.1' && $tasks2['whatsNew']['improved'] === [] && $tasks2['detail']['url'] !== $tasks['detail']['url']
      && is_file($detailFile) && count(glob("$tmp/data/public/v1/apps/com.example.tasks-*.json")) === 2,
      'a new release has a new detail; the one an index a device has may still name stays');
touch($detailFile, time() - (Phoenix\Marketplace\Catalog::EXPIRES_DAYS + 1) * 86400);
$app->catalog->publish();
check(!is_file($detailFile) && count(glob("$tmp/data/public/v1/apps/com.example.tasks-*.json")) === 1,
      '... until every index that named it has expired');

// ---- A developer's web app ----------------------------------------------------------------------
[$s, $r] = $call('POST', '/api/apps', ['kind' => 'pwa', 'id' => 'com.example.weather', 'manifest' => 'http://weather.example.com/m.json'], $dev['token']);
check($s === 400, 'a web app needs an https manifest');
[$s, $r] = $call('POST', '/api/apps', ['kind' => 'pwa', 'id' => 'com.example.weather', 'manifest' => 'https://weather.example.com/m.json',
                                       'title' => 'Weather', 'categories' => ['Weather']], $dev['token']);
check($s === 200 && $r['app']['status'] === 'pending' && $r['app']['origin'] === 'https://weather.example.com', 'a web app submission waits for review');
[$s] = $call('POST', '/api/admin/apps/com.example.weather/list', [], $admin);
[$s, $r] = $call('GET', '/api/apps/com.example.weather');
check($s === 200 && $r['app']['status'] === 'listed', 'an admin lists it');

// ---- Reviews -------------------------------------------------------------------------------------
[$s] = $call('POST', '/api/apps/com.example.notes/reviews', ['stars' => 5, 'text' => 'Great']);
check($s === 401, 'reviews need an account');
$call('POST', '/api/apps/com.example.notes/reviews', ['stars' => 5, 'text' => 'Great'], $user['token']);
[$s, $r] = $call('POST', '/api/apps/com.example.notes/reviews', ['stars' => 3, 'text' => 'OK after all'], $user['token']);
$call('POST', '/api/apps/com.example.notes/reviews', ['stars' => 4], $dev['token']);
check($r['rating'] === ['stars' => 3.0, 'count' => 1], 'one review per account; a second one replaces it');
[$s, $r] = $call('GET', '/api/apps/com.example.notes/reviews');
check(count($r['reviews']) === 2 && $r['reviews'][0]['name'] === 'Dana Dev', 'the reviews, newest first');
[$s, $r] = $call('POST', '/api/apps/com.example.notes/reviews', ['stars' => 9], $user['token']);
check($s === 400, 'stars are 1 to 5');
$app->catalog->publish();
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$notes = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'com.example.notes'))[0] ?? null;
check($notes['rating'] === ['stars' => 3.5, 'count' => 2], 'the index carries the average');

// ---- Opt-outs and reports --------------------------------------------------------------------------
[$s, $r] = $call('POST', '/api/optout', ['origin' => 'https://x.com/home', 'contact' => 'legal@x.example', 'text' => 'Please remove']);
check($s === 200, 'a site asks not to be listed');
[$s, $q] = $call('GET', '/api/admin/queue', null, $admin);
check(count($q['optouts']) === 1 && $q['optouts'][0]['origin'] === 'https://x.com', '... the request is queued with its origin');
[$s, $r] = $call('POST', '/api/admin/optouts/' . $q['optouts'][0]['id'] . '/accept', [], $admin);
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
check($r['pulled'] === 1 && !array_filter($idx['apps'], fn ($a) => $a['id'] === 'org.webosphoenix.pwa.x'), 'accepting it pulls the listing');
$app->catalog->seedCurated(dirname(__DIR__) . '/catalog/curated-pwas.json');
$row = $app->db->one('SELECT status FROM apps WHERE id = ?', ['org.webosphoenix.pwa.x']);
check($row['status'] === 'pulled', '... and seeding the curated list again does not bring it back');
$list = json_decode(file_get_contents(dirname(__DIR__) . '/catalog/curated-pwas.json'), true);
$gone = array_shift($list['apps']);
if ($gone['id'] === 'org.webosphoenix.pwa.x') {
    $gone = array_shift($list['apps']);
}
file_put_contents("$tmp/fewer.json", json_encode($list));
$st = fn (string $id) => $app->db->one('SELECT status FROM apps WHERE id = ?', [$id])['status'];
$app->catalog->seedCurated("$tmp/fewer.json");
check($st($gone['id']) === 'listed', 'seeding a few curated web apps leaves the others listed');
$app->catalog->seedCurated("$tmp/fewer.json", true);
check($st($gone['id']) === 'gone' && $st('org.webosphoenix.pwa.x') === 'pulled',
      'seeding the whole list: a curated web app it no longer has is not listed (a pulled one stays pulled)');
$app->catalog->seedCurated(dirname(__DIR__) . '/catalog/curated-pwas.json', true);
check($st($gone['id']) === 'listed' && $st('org.webosphoenix.pwa.x') === 'pulled', '... and is listed again when the list has it back');
[$s] = $call('POST', '/api/reports', ['appId' => 'com.example.notes', 'kind' => 'malware', 'text' => 'mines coins']);
[$s2] = $call('POST', '/api/reports', ['appId' => 'com.example.notes', 'kind' => 'meh']);
check($s === 200 && $s2 === 400, 'reports of a known kind are taken');

// ---- Builds only go up ------------------------------------------------------------------------------
$b1 = $app->catalog->publish()['build'];
$b2 = $app->catalog->publish()['build'];
check($b2 === $b1 + 1, 'every publish is a new build');

// ---- Screenshots on other sites: copies too ------------------------------------------------------
$shot = 'https://shots.example.com/one.png';
$app->db->run('UPDATE apps SET screenshots = ? WHERE id = ?', [json_encode([$shot]), 'org.webosphoenix.pwa.devdocs']);
$app->catalog->publish();
$dd = array_values(array_filter(json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true)['apps'],
                                fn ($a) => $a['id'] === 'org.webosphoenix.pwa.devdocs'))[0];
$shotName = basename($dd['screenshots'][0]);
check(str_starts_with($dd['screenshots'][0], 'http://127.0.0.1:9999/v1/screenshots/copy/org.webosphoenix.pwa.devdocs-'),
      'a screenshot on another site is named as the catalog\'s copy');
$iconReply = null;
check($app->catalog->mediaCopy('screenshot', $shotName) === null, '... one that cannot be had is not there (the gallery leaves it out)');
$app->db->run('UPDATE apps SET screenshots = ? WHERE id = ?', [json_encode(['https://shots.example.com/two.png']), 'org.webosphoenix.pwa.devdocs']);
$iconReply = $png;
$two = $app->catalog->mediaCopy('screenshot', 'org.webosphoenix.pwa.devdocs-' . substr(sha1('https://shots.example.com/two.png'), 0, 12));
check($two === ['image/png', $png, true] && end($iconFetched) === 'https://shots.example.com/two.png', '... one that comes is kept and served');

// ---- Fetching the copies: only public sites (SafeFetch) ---------------------------------------------
use Phoenix\Marketplace\SafeFetch;
$refused = ['127.0.0.1', '127.255.0.9', '10.1.2.3', '172.16.5.4', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1',
            '100.127.255.255', '0.0.0.0', '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255', '192.0.2.7', '198.18.0.1',
            '::', '::1', '::127.0.0.1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::a00:1', '2002:a00:1::', 'fc00::1', 'fd12:3456::1',
            'fe80::1', 'febf::1', 'ff02::1', '2001:db8::1', '2001::1', 'not-an-ip'];
$public = ['8.8.8.8', '1.1.1.1', '100.63.255.255', '100.128.0.1', '172.32.0.1', '192.169.0.1', '93.184.216.34', '2606:4700::1111', '2a00:1450::1'];
$bad = array_filter($refused, fn ($ip) => SafeFetch::isPublic($ip));
$good = array_filter($public, fn ($ip) => !SafeFetch::isPublic($ip));
check(!$bad && !$good, 'SafeFetch: loopback, private, link-local, shared, multicast, reserved and IPv4-in-IPv6 addresses are refused ('
      . implode(' ', $bad) . ') and public ones taken (' . implode(' ', $good) . ')');
$dns = ['meta.example' => ['169.254.169.254'], 'mixed.example' => ['93.184.216.34', '10.0.0.5'], 'ok.example' => ['93.184.216.34'],
        'ok6.example' => ['2606:4700::1111'], 'v6local.example' => ['fd00::1']];
$f = new SafeFetch(false, fn (string $h) => $dns[$h] ?? []);
$planRefused = [];
foreach (['http://ok.example/i.png', 'https://u:p@ok.example/i.png', 'ftp://ok.example/i.png', 'https://10.0.0.1/i.png', 'https://[::1]/i.png',
          'https://[::ffff:127.0.0.1]/i.png', 'https://169.254.169.254/latest/meta-data/', 'https://meta.example/i.png',
          'https://mixed.example/i.png', 'https://v6local.example/i.png', 'https://none.example/i.png', 'http://127.0.0.1/i.png'] as $u) {
    if ($f->plan($u) !== null) {
        $planRefused[] = $u;
    }
}
check(!$planRefused, 'SafeFetch: http, credentials, other schemes, internal addresses and names that resolve to one (any of their addresses) are refused ('
      . implode(' ', $planRefused) . ')');
check(SafeFetch::pin((array) $f->plan('https://ok.example/i.png')) === 'ok.example:443:93.184.216.34'
      && SafeFetch::pin((array) $f->plan('https://ok6.example:8443/i.png')) === 'ok6.example:8443:[2606:4700::1111]',
      'SafeFetch: a public site\'s request is pinned to the address checked');

// A site on this computer, which only the explicit local mode (the simulator's, the tests') reaches.
$sock = stream_socket_server('tcp://127.0.0.1:0');
$port = (int) substr(strrchr(stream_socket_get_name($sock, false), ':'), 1);
fclose($sock);
file_put_contents("$tmp/site.php", '<?php
$p = parse_url($_SERVER["REQUEST_URI"], PHP_URL_PATH);
$png = "\x89PNG\r\n\x1a\n" . str_repeat("\0", 24);
if ($p === "/icon.png") { header("Content-Type: image/png"); echo $png; return; }
if ($p === "/big.png") { header("Content-Type: image/png"); echo $png . str_repeat("\0", 3 * 1024 * 1024); return; }
$to = ["/to-metadata" => "http://169.254.169.254/latest/meta-data/", "/to-private-name" => "http://inside.example:' . $port . '/icon.png",
       "/to-relative" => "/icon.png", "/loop" => "/loop", "/to-https-local" => "https://127.0.0.1:' . $port . '/icon.png"];
if (isset($to[$p])) { header("Location: " . $to[$p], true, 302); return; }
http_response_code(404);');
$site = serve(["127.0.0.1:$port", "$tmp/site.php"]);
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $port); $i++) {
    usleep(100000);
}
$lookups = [];
$resolver = function (string $h) use (&$lookups) {
    $lookups[] = $h;
    // Rebinding: the first answer is the allowed one, any later one an internal address.
    if ($h === 'rebind.example') {
        return count(array_keys($lookups, 'rebind.example')) === 1 ? ['127.0.0.1'] : ['10.0.0.1'];
    }
    return $h === 'inside.example' ? ['10.0.0.9'] : [];
};
$local = new SafeFetch(true, $resolver);
$base = "http://127.0.0.1:$port";
check($local->get("$base/icon.png", 1 << 20) === $png, 'SafeFetch local mode: the local test site is reached');
check((new SafeFetch(false, $resolver))->get("$base/icon.png", 1 << 20) === null, '... and only in local mode');
$got = $local->get("http://rebind.example:$port/icon.png", 1 << 20);
check($got === $png && count(array_keys($lookups, 'rebind.example')) === 1,
      'SafeFetch: the connection goes to the address checked, looked up once (a name only the check resolves; rebinding answers later go unasked)');
check($local->get("$base/to-metadata", 1 << 20) === null && str_contains($local->refused, '169.254.169.254'),
      'SafeFetch: a redirect to the cloud metadata address is refused (' . $local->refused . ')');
check($local->get("$base/to-private-name", 1 << 20) === null && str_contains($local->refused, '10.0.0.9'),
      'SafeFetch: a redirect to a name that resolves to a private address is refused (' . $local->refused . ')');
check($local->get("$base/to-relative", 1 << 20) === $png, 'SafeFetch: a redirect on the same site is followed, and checked again');
check($local->get("$base/loop", 1 << 20) === null && $local->refused === 'too many redirects', 'SafeFetch: three redirects at most');
check($local->get("$base/big.png", 1 << 20) === null && str_contains($local->refused, 'larger than'), 'SafeFetch: no more than the size allowed');
check($local->get('http://10.0.0.1/i.png', 1 << 20) === null && $local->get('https://[fe80::1]/i.png', 1 << 20) === null,
      'SafeFetch local mode: still nothing internal besides 127.0.0.1');
// Only this computer (MARKETPLACE_FETCH_LOCAL=only, the browser tests' catalogs): a public site is
// neither fetched nor looked up, so a test never waits on one.
$lookups = [];
$only = new SafeFetch(false, $resolver, null, 8, true);
$ok = $only->get("$base/icon.png", 1 << 20) === $png;
$onlyRefused = [];
foreach (['https://ok.example/i.png', "http://rebind.example:$port/icon.png", "$base/to-private-name"] as $u) {
    if ($only->get($u, 1 << 20) !== null || !str_contains($only->refused, 'not on this computer')) {
        $onlyRefused[] = "$u ($only->refused)";
    }
}
check($ok && !$onlyRefused && !$lookups, 'SafeFetch only-local mode: 127.0.0.1 is reached, and no other host is asked or looked up ('
      . implode(' ', $onlyRefused) . implode(' ', $lookups) . ')');
$cfg = function (string|false $v): array {
    $v === false ? putenv('MARKETPLACE_FETCH_LOCAL') : putenv("MARKETPLACE_FETCH_LOCAL=$v");
    $c = marketplace_config();
    return [$c['fetch_local'], $c['fetch_only_local']];
};
check($cfg(false) === [false, false] && $cfg('1') === [true, false] && $cfg('only') === [true, true] && $cfg('yes') === [false, false],
      'MARKETPLACE_FETCH_LOCAL: 1 adds 127.0.0.1, only is 127.0.0.1 alone, anything else neither');
putenv('MARKETPLACE_FETCH_LOCAL=only');
$fromOnly = SafeFetch::fromConfig(['fetch_resolve' => $resolver] + marketplace_config());
putenv('MARKETPLACE_FETCH_LOCAL');
check($fromOnly->get("$base/icon.png", 1 << 20) === $png && $fromOnly->get('https://ok.example/i.png', 1 << 20) === null
      && str_contains($fromOnly->refused, 'not on this computer') && !$lookups, '... and the catalog\'s copies follow it');
proc_terminate($site);

// ---- Connector packages in the catalog (phase C4) ----------------------------------------------
// A connector that passes the connector rules is taken (kind "connector"), reviewed as any
// package here, and once approved it is in the index with its account types for Connections
// (builtin false), from its template and its catalog.json.
$details = ['templateId' => 'org.example.foo', 'summary' => 'Foo\'s contacts on this device.', 'protocols' => ['foo-rest'],
            'auth' => ['type' => 'password', 'registration' => 'required'], 'server' => 'fixed',
            'privacy' => ['dataGoesTo' => 'Foo\'s servers', 'e2ee' => false, 'phoenixServers' => 'none'], 'help' => 'https://foo.example.org/help',
            'featured' => true];
$connector = function (string $version, ?array $meta, array $more = []) use ($tmp, $connectorFiles): string {
    $files = $more + $connectorFiles;
    if ($meta !== null) {
        $files['usr/palm/applications/org.example.foo/catalog.json'] = json_encode($meta);
    }
    return ipk($tmp, 'org.example.foo', $version, $files, [], ['vendor' => 'Example Ltd', 'requiredPermissions' => []]);
};
[$s, $r] = $call('POST', '/api/apps/packages', $connector('1.0.0', null), $dev['token']);
check($s === 400 && str_contains($r['error'], 'catalog.json'), 'a connector without catalog.json is refused, saying what it is for');
[$s, $r] = $call('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [['privacy' => ['e2ee' => 'no']] + $details]]), $dev['token']);
check($s === 400 && str_contains($r['error'], 'catalog.json, org.example.foo: privacy'), "catalog.json is checked as catalog/accounts.json is ($r[error])");
[$s, $r] = $call('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [['templateId' => 'org.example.bar'] + $details]]), $dev['token']);
check($s === 400 && str_contains($r['error'], 'nothing for the template org.example.foo'), 'catalog.json names each template');
$badService = ['usr/palm/applications/org.example.foo/service/package.json' => json_encode(['name' => 'com.other.service.foo', 'main' => 'service.js'])];
[$s, $r] = $call('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [$details]], $badService), $dev['token']);
check($s === 400 && str_contains($r['error'], "the Marketplace's checks") && str_contains($r['error'], 'C5 '), "a connector that breaks a rule is refused with the rule (C5)");
[$s, $r] = $call('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [$details]]), $dev['token']);
check($s === 200 && $r['app']['kind'] === 'connector' && $r['release']['state'] === 'pending' && !isset($r['publish']),
      'a connector that passes is taken, kind "connector", and waits for review (a catalog that is not a development one)' . ($s === 200 ? '' : " ($r[error])"));
$crid = (int) $r['release']['id'];
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'org.example.foo', '1.1.0'), $dev['token']);
check($s === 400 && str_contains($r['error'], 'listed as a connector'), 'an app cannot take over a connector\'s id');
[$s, $r] = $call('POST', "/api/admin/releases/$crid/approve", [], $admin);
$idx = json_decode(file_get_contents("$tmp/data/public/v1/index.json"), true);
$entry = array_values(array_filter($idx['apps'], fn ($a) => $a['id'] === 'org.example.foo'))[0] ?? null;
check($s === 200 && $entry && $entry['kind'] === 'connector' && $entry['version'] === '1.0.0'
      && $entry['release']['sha256'] === hash_file('sha256', "$tmp/data/public/v1/packages/org.example.foo_1.0.0_all.ipk"),
      'approved: the connector is in the index (kind "connector", its release signed as an app\'s)');
$types = array_column($idx['accounts'], null, 'templateId');
$foo = $types['org.example.foo'] ?? null;
check($foo && $foo['title'] === 'Foo' && $foo['provider'] === 'Example Ltd', 'its account type: the template\'s name, the app\'s vendor');
check($foo && $foo['package'] === ['id' => 'org.example.foo', 'builtin' => false] && $foo['capabilities'] === [['capability' => 'CONTACTS']]
      && $foo['auth'] === ['type' => 'password', 'registration' => 'required'] && $foo['server'] === 'fixed' && $foo['status'] === 'experimental'
      && $foo['push'] === 'poll' && $foo['help'] === 'https://foo.example.org/help' && $foo['featured'] === false
      && $foo['privacy']['dataGoesTo'] === 'Foo\'s servers' && $foo['summary'] === 'Foo\'s contacts on this device.',
      '... not built in, the template\'s capabilities, the developer\'s details, experimental by default, never featured by its developer');
$icon = "$tmp/data/public/v1/icons/accounts/org.example.foo.png";
check($foo && $foo['icon'] === 'http://127.0.0.1:9999/v1/icons/accounts/org.example.foo.png' && is_file($icon)
      && \Phoenix\Marketplace\Catalog::imageType((string) file_get_contents($icon)) === 'png', '... and the template\'s icon, published with the catalog');
check(array_key_last($types) === 'org.example.foo' && isset($types['com.webosphoenix.dav']), '... after the built-in account types');
// A development catalog (MARKETPLACE_DEV: serve.sh's, the simulator's) approves and publishes an upload at once.
putenv('MARKETPLACE_DEV=1');
$devCfg = marketplace_config();
putenv('MARKETPLACE_DEV');
check($devCfg['dev'] === true && marketplace_config()['dev'] === false, 'MARKETPLACE_DEV=1 makes a development catalog; nothing else does');
$devApp = new App(['data' => "$tmp/dev", 'dsn' => "sqlite:$tmp/dev/marketplace.sqlite"] + $devCfg);
$devApp->catalog->publish();
$localDev = $devApp->api->createAccount('Local developer', 'developer@localhost.localdomain', 'developer');
[$s, $r] = $devApp->api->handle('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [$details]]), 'Bearer ' . $localDev['token']);
check(Phoenix\Marketplace\Availability::kindFor('com.palm.app.calendar', 'ipk', 'admin', false) === 'phoenix'
      && Phoenix\Marketplace\Availability::kindFor('com.palm.app.calendar', 'ipk', 'developer', false) === 'web'
      && Phoenix\Marketplace\Availability::kindFor('com.palm.app.calendar', 'ipk', null, false) === 'web',
      'a 2.0 app that keeps its original id (com.palm.*) is "phoenix" when Phoenix publishes it, and not from anyone else');
$devIdx = json_decode((string) file_get_contents("$tmp/dev/public/v1/index.json"), true);
check($s === 200 && $r['release']['state'] === 'approved' && $r['app']['status'] === 'listed' && ($r['publish']['build'] ?? 0) === 2
      && in_array('org.example.foo', array_column($devIdx['accounts'], 'templateId'), true),
      'a development catalog: the connector is approved and published on upload, and Connections lists it');
[$s, $r] = $devApp->api->handle('POST', '/api/apps/packages', $connector('1.0.0', ['accountTypes' => [$details]], $badService), 'Bearer ' . $localDev['token']);
check($s === 400 && str_contains($r['error'], 'C5 '), '... and still checks it against the connector rules');
// The kit's own example, as serve.sh seeds it: its catalog.json passes.
$feedsDir = dirname(__DIR__, 3) . '/apps/shared/connector-kit/examples/feeds';
$feedsFiles = [];
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($feedsDir, FilesystemIterator::SKIP_DOTS));
foreach ($it as $f) {
    $rel = substr($f->getPathname(), strlen($feedsDir) + 1);
    if (!preg_match('#(^|/)(test|node_modules)/#', $rel)) {
        $feedsFiles["usr/palm/applications/org.example.feeds/$rel"] = (string) file_get_contents($f->getPathname());
    }
}
$feedsInfo = json_decode($feedsFiles['usr/palm/applications/org.example.feeds/appinfo.json'], true);
$feeds = ipk($tmp, 'org.example.feeds', $feedsInfo['version'], $feedsFiles, [], $feedsInfo);
[$s, $r] = $devApp->api->handle('POST', '/api/apps/packages', $feeds, 'Bearer ' . $localDev['token']);
$devIdx = json_decode((string) file_get_contents("$tmp/dev/public/v1/index.json"), true);
$feedType = array_column($devIdx['accounts'], null, 'templateId')['org.example.feeds'] ?? null;
check($s === 200 && $feedType && $feedType['title'] === 'News Feed (example)' && $feedType['capabilities'] === [['capability' => 'FEEDS', 'direction' => 'read-only']]
      && $feedType['status'] === 'experimental' && $feedType['package']['builtin'] === false,
      'the News Feed example passes, its FEEDS capability read-only (readOnlyData)' . ($s === 200 ? '' : " ($r[error])"));

// Phoenix's own connector packages (the ones it comes with, pre-installed): an admin uploads
// them (bin/marketplace.php upload --phoenix; serve.sh does it), in Phoenix's namespaces.
$appFiles = function (string $dir, string $id): array {
    $out = [];
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
        $rel = substr($f->getPathname(), strlen($dir) + 1);
        if (!preg_match('#(^|/)(test|node_modules)/#', $rel)) {
            $out["usr/palm/applications/$id/$rel"] = (string) file_get_contents($f->getPathname());
        }
    }
    return $out;
};
$fediFiles = $appFiles(dirname(__DIR__, 3) . '/apps/fediverse', 'org.webosphoenix.fediverse');
$fediInfo = json_decode($fediFiles['usr/palm/applications/org.webosphoenix.fediverse/appinfo.json'], true);
$fediIpk = ipk($tmp, 'org.webosphoenix.fediverse', $fediInfo['version'], $fediFiles, [], $fediInfo);
[$s, $r] = $devApp->api->handle('POST', '/api/apps/packages', $fediIpk, 'Bearer ' . $localDev['token']);
check($s === 400 && str_contains($r['error'], "Phoenix's own"), 'a developer cannot upload Phoenix\'s own connector');
$devAdmin = $devApp->api->createAccount('Admin', 'admin@localhost.localdomain', 'admin');
[$s, $r] = $devApp->api->handle('POST', '/api/apps/packages', $fediIpk, 'Bearer ' . $devAdmin['token']);
$devIdx = json_decode((string) file_get_contents("$tmp/dev/public/v1/index.json"), true);
$fediApp = array_values(array_filter($devIdx['apps'], fn ($a) => $a['id'] === 'org.webosphoenix.fediverse'))[0] ?? null;
$fediTypes = array_values(array_filter($devIdx['accounts'], fn ($t) => $t['templateId'] === 'com.webosphoenix.fediverse'));
check($s === 200 && $fediApp && $fediApp['kind'] === 'connector' && count($fediTypes) === 1
      && $fediTypes[0]['package'] === ['id' => 'org.webosphoenix.fediverse', 'builtin' => false, 'preinstalled' => true] && $fediTypes[0]['featured'] === true,
      'the Fediverse, Phoenix\'s own (an admin\'s upload, its namespaces): in the index to install again, its account type once, '
      . 'catalog/accounts.json\'s (pre-installed, featured)' . ($s === 200 ? '' : " ($r[error])"));
// Every connector package serve.sh uploads (preinstalled.json: those Phoenix comes with, and its
// "firstParty" ones that are in the catalog only): its catalog.json passes the catalog's rules for
// an account type, as the upload checks it (Catalog::connectorTypes). serve.sh goes on past a
// refused one, so without this a connector would only be missing from Connections.
$preinstalled = json_decode((string) file_get_contents(dirname(__DIR__, 3) . '/apps/marketplace/service/etc/palm/marketplace/preinstalled.json'), true);
$seeded = array_merge($preinstalled['packages'], $preinstalled['firstParty'] ?? []);
$refused = [];
foreach ($seeded as $p) {
    $pFiles = $appFiles(dirname(__DIR__, 3) . '/' . $p['from'], $p['id']);
    $pInfo = json_decode($pFiles["usr/palm/applications/{$p['id']}/appinfo.json"] ?? 'null', true) ?: [];
    try {
        $pTypes = array_column(array_column($app->catalog->connectorTypes(ipk($tmp, $p['id'], (string) ($pInfo['version'] ?? '1.0.0'), $pFiles, [], $pInfo)), 0), 'templateId');
        if (array_diff($p['templates'] ?? [], $pTypes)) {
            $refused[] = "$p[id]: no account type for " . implode(', ', array_diff($p['templates'], $pTypes));
        }
    } catch (Phoenix\Marketplace\CheckFailed $e) {
        $refused[] = "$p[id]: " . $e->getMessage();
    }
}
check(count($seeded) >= 13 && !$refused, 'every connector package serve.sh uploads passes the catalog\'s rules for its account types ('
      . count($seeded) . ' packages' . ($refused ? '; refused: ' . implode('; ', $refused) : '') . ')');

// ---- Packages Phoenix hosts: an upstream's open-source web app, listed by an admin ---------------
// (bin/web-apps.py packs it and runs `upload --phoenix --listing`.)
$adminAccount = $app->db->one("SELECT * FROM accounts WHERE role = 'admin' ORDER BY id");
$hosted = $app->catalog->submitPackage($adminAccount, ipk($tmp, 'ai.example.paint', '0.8.2', [], [], ['vendor' => 'Example Team']));
$hostedRelease = $hosted['release']['state'] === 'pending' ? $app->catalog->decideRelease((int) $hosted['release']['id'], true, $adminAccount) : $hosted['release'];
$lst = "$tmp/listing";
@mkdir("$lst/shots", 0755, true);
file_put_contents("$lst/icon.png", $png);
file_put_contents("$lst/shots/1.png", $png . 'one');
file_put_contents("$lst/shots/2.jpg", "\xff\xd8\xff\xe0" . str_repeat("\0", 20));
file_put_contents("$lst/bad.svg", '<svg onload="x"/>');
$listed = $app->catalog->applyListing('ai.example.paint', [
    'title' => 'Paint', 'developer' => 'Example Team', 'developerUrl' => 'https://example.org/team', 'summary' => 'Paint pictures',
    'description' => 'Our words about it.', 'categories' => ['Graphics'], 'license' => 'MIT OR Apache-2.0',
    'homepage' => 'https://example.org/paint', 'source' => 'https://example.org/paint/src/v0.8.2',
    'releaseNotesUrl' => 'https://example.org/paint/releases/tag/v0.8.2',
    'icon' => 'icon.png', 'screenshots' => ['shots/1.png', 'shots/2.jpg'],
], $lst);
$pubH = $app->catalog->publish();
$idxH = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
$paint = array_values(array_filter($idxH['apps'], fn ($a) => $a['id'] === 'ai.example.paint'))[0] ?? null;
check($hostedRelease['state'] === 'approved' && $paint && $paint['kind'] === 'ipk' && $paint['title'] === 'Paint'
      && $paint['developer'] === ['name' => 'Example Team', 'url' => 'https://example.org/team'] && $paint['license'] === 'MIT OR Apache-2.0'
      && $paint['source'] === 'https://example.org/paint/src/v0.8.2' && $paint['homepage'] === 'https://example.org/paint'
      && $paint['categories'] === ['Graphics'] && $paint['description'] === 'Our words about it.' && $paint['version'] === '0.8.2'
      && $paint['releaseNotesUrl'] === 'https://example.org/paint/releases/tag/v0.8.2' && !isset($paint['whatsNew']),
      'a hosted package\'s listing: its upstream as the developer, its licence, source, homepage and release notes, our description');
check(str_starts_with($paint['icon'], 'http://127.0.0.1:9999/v1/icons/ai.example.paint.png?') && is_file("$tmp/data/public/v1/icons/ai.example.paint.png")
      && count($paint['screenshots']) === 2 && str_starts_with($paint['screenshots'][1], 'http://127.0.0.1:9999/v1/screenshots/ai.example.paint/2.jpg?')
      && file_get_contents("$tmp/data/public/v1/screenshots/ai.example.paint/1.png") === $png . 'one',
      '... its icon and screenshots are published with the catalog, each address changing with its picture');
$threw = function (callable $f): string {
    try { $f(); } catch (Phoenix\Marketplace\CheckFailed $e) { return $e->getMessage(); }
    return '';
};
check(str_contains($threw(fn () => $app->catalog->applyListing('ai.example.paint', ['icon' => 'bad.svg'], $lst)), 'not a PNG, JPEG or WebP')
      && str_contains($threw(fn () => $app->catalog->applyListing('ai.example.paint', ['source' => 'http://example.org/'], $lst)), 'https://')
      && str_contains($threw(fn () => $app->catalog->applyListing('ai.example.paint', ['releaseNotesUrl' => 'http://example.org/'], $lst)), 'releaseNotesUrl, an https:// address')
      && str_contains($threw(fn () => $app->catalog->applyListing('ai.example.paint', ['owner' => 'x'], $lst)), 'unknown fields')
      && str_contains($threw(fn () => $app->catalog->applyListing('ai.example.none', ['title' => 'x'], $lst)), 'No app'),
      'a listing: pictures by their own bytes (no SVG), https addresses, known fields, a listed app');
$app->catalog->applyListing('ai.example.paint', ['screenshots' => ['shots/1.png']], $lst);
check(!is_file("$tmp/data/public/v1/screenshots/ai.example.paint/2.jpg") && count($app->catalog->app('ai.example.paint')['screenshots']) === 1
      && $app->catalog->app('ai.example.paint')['title'] === 'Paint',
      '... a new list of screenshots replaces the old one; what it leaves out stays as it was');
// The CLI: upload --phoenix --listing, again with the same bytes (a re-run): the listing only.
$bytesH = ipk($tmp, 'ai.example.draw', '1.0.0');
file_put_contents("$tmp/draw.ipk", $bytesH);
file_put_contents("$lst/draw.json", json_encode(['title' => 'Draw', 'developer' => 'Draw Folk', 'license' => 'MIT', 'source' => 'https://example.org/draw']));
$cli = fn (array $args) => proc_close(proc_open(['php', __DIR__ . '/../bin/marketplace.php', ...$args], [1 => ['file', '/dev/null', 'w'], 2 => ['file', "$tmp/cli.err", 'w']], $pp,
                                               null, ['MARKETPLACE_DATA' => getenv('MARKETPLACE_DATA'), 'MARKETPLACE_BASE_URL' => 'http://127.0.0.1:9999/v1/', 'PATH' => getenv('PATH')]));
$first = $cli(['upload', '--phoenix', '--listing', "$lst/draw.json", "$tmp/draw.ipk"]);
file_put_contents("$lst/draw.json", json_encode(['summary' => 'Diagrams']));
$again = $cli(['upload', '--phoenix', '--listing', "$lst/draw.json", "$tmp/draw.ipk"]);
$other = $cli(['upload', '--phoenix', '--listing', "$lst/draw.json", "$tmp/d.ipk"]);
$drawApp = (new App(marketplace_config()))->catalog->app('ai.example.draw');
check($first === 0 && $again === 0 && $other !== 0 && $drawApp && $drawApp['developer_name'] === 'Draw Folk' && $drawApp['summary'] === 'Diagrams'
      && $drawApp['source'] === 'https://example.org/draw' && count($drawApp['releases']) === 1 && $drawApp['releases'][0]['state'] === 'approved',
      'upload --phoenix --listing: approved and listed; the same version again only lists it again');
file_put_contents("$tmp/draw2.ipk", ipk($tmp, 'ai.example.draw', '1.0.0', ["usr/palm/applications/ai.example.draw/x.js" => 'changed']));
check($cli(['upload', '--phoenix', '--listing', "$lst/draw.json", "$tmp/draw2.ipk"]) !== 0
      && str_contains((string) file_get_contents("$tmp/cli.err"), 'uploaded already'),
      '... but other bytes under a version uploaded already are refused');

// ---- bin/web-apps.py: its own tests, and its packages as the catalog reads them -------------------------
$wat = "$tmp/web-apps";
exec('python3 -I ' . escapeshellarg(__DIR__ . '/web-apps-test.py') . ' ' . escapeshellarg($wat) . ' 2>&1', $watOut, $watCode);
foreach ($watOut as $line) {
    if (str_starts_with($line, 'FAIL')) {
        echo "$line (web-apps-test.py)\n";
    }
}
check($watCode === 0, 'bin/web-apps.py: ' . (end($watOut) ?: 'no output') . ' (tests/web-apps-test.py)');
$hostedIpk = is_file("$wat/sample.ipk") ? Phoenix\Marketplace\Ipk::check((string) file_get_contents("$wat/sample.ipk")) : null;
check($hostedIpk && $hostedIpk['appId'] === 'org.example.paint' && $hostedIpk['version'] === '1.2.3' && $hostedIpk['appinfo']['vendor'] === 'Example'
      && in_array('usr/palm/applications/org.example.paint/licenses/LICENSE', $hostedIpk['files'], true)
      && $hostedIpk['control']['Source'] === 'https://example.org/src',
      'a package web-apps.py packs passes the catalog\'s checks: the upstream as vendor, its licence files, its source');
$twoIpk = is_file("$wat/default-app.ipk") ? Phoenix\Marketplace\Ipk::check((string) file_get_contents("$wat/default-app.ipk")) : null;
check($twoIpk && $twoIpk['appId'] === 'com.example.calc' && $twoIpk['appinfo']['removable'] === true
      && ($twoIpk['changelog']['versions'][0]['version'] ?? null) === '4.0.0' && !isset($twoIpk['changelog']['unreleased']),
      '... and so does a 2.0 app it packs from a checkout, removable, with its update log');
// Home, a 2.0 app offered in the Marketplace only, uploaded with the listing web-apps.py writes for it.
$homeUp = is_file("$wat/home.ipk") ? $cli(['upload', '--phoenix', '--listing', "$wat/home-listing.json", "$wat/home.ipk"]) : -1;
$homeApp = (new App(marketplace_config()))->catalog->app('org.webosphoenix.home');
check($homeUp === 0 && $homeApp && $homeApp['title'] === 'Home' && $homeApp['categories'] === ['Phoenix 2.0', 'Utilities']
      && str_contains($homeApp['summary'], 'not affiliated with the Open Home Foundation') && $homeApp['releases'][0]['state'] === 'approved',
      'a Marketplace-only 2.0 app (Home) is published with its listing: not affiliated with the Open Home Foundation, under Utilities'
      . ($homeUp === 0 ? '' : ' (' . trim((string) @file_get_contents("$tmp/cli.err")) . ')'));

// ---- Device classes and kinds (docs/APP-STORE.md 3.17) -----------------------------------------
$lists = Phoenix\Marketplace\Availability::lists();
check(array_column($lists['deviceClasses'], 'id') === ['phone', 'tablet', 'desktop']
      && array_column($lists['appKinds'], 'id') === ['phoenix', 'legacy', 'web', 'native', 'local']
      && array_column($lists['feeds'], 'id') === ['catalog', 'connectors', 'appmuseum', 'preware'],
      'one list of device classes, kinds and feeds: the device\'s own (apps/marketplace/service/lib/availability.json)');
$app->catalog->publish();
$idx = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
$byId = array_column($idx['apps'], null, 'id');
$aPwa = array_values(array_filter($idx['apps'], fn ($e) => $e['kind'] === 'pwa'))[0];
check(array_filter($idx['apps'], fn ($e) => !isset($e['appKind'], $e['deviceClasses'])) === []
      && $aPwa['appKind'] === 'web' && $aPwa['deviceClasses'] === ['phone', 'tablet', 'desktop'],
      'every entry says its kind and the device classes it is offered on: a curated web app is "web", on every class');
check($idx['availability']['deviceClasses'] === ['phone', 'tablet', 'desktop'] && $idx['availability']['appKinds'][1] === 'legacy'
      && str_contains($index = (string) file_get_contents("$tmp/data/public/v1/index.json"), '"off": {' . "\n" . '            "kinds": {},'),
      'the index says the lists and what is off where (nothing yet: {} for each)');
check(($byId['com.example.notes']['appKind'] ?? '') === 'web' && ($byId['org.webosphoenix.home']['appKind'] ?? '') === 'phoenix',
      'a developer\'s packaged web app is "web"; a 2.0 app (Phoenix\'s namespace) "phoenix"');
$devIdx = json_decode((string) file_get_contents("$tmp/dev/public/v1/index.json"), true);
$devById = array_column($devIdx['apps'], null, 'id');
check(($devById['org.example.feeds']['appKind'] ?? '') === 'local' && ($devById['org.example.foo']['appKind'] ?? '') === 'local'
      && ($devById['org.webosphoenix.fediverse']['appKind'] ?? '') === 'phoenix',
      'on a development catalog the local developer\'s uploads are "local" (sideloaded); Phoenix\'s own connector "phoenix"');
// A package says the classes it is made for (appinfo.json phoenix.deviceClasses).
$tabletIpk = ipk($tmp, 'org.example.sketch', '1.0.0', [], [], ['phoenix' => ['deviceClasses' => ['desktop', 'tablet']]]);
[$s, $r] = $call('POST', '/api/apps/packages', $tabletIpk, $dev['token']);
[$s2] = $call('POST', "/api/admin/releases/{$r['release']['id']}/approve", [], $admin);
$idx = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
$sketch = array_column($idx['apps'], null, 'id')['org.example.sketch'] ?? null;
check($s === 200 && $s2 === 200 && $sketch && $sketch['deviceClasses'] === ['tablet', 'desktop'] && $sketch['appKind'] === 'web',
      'a package made for tablets and desktops (appinfo.json phoenix.deviceClasses) is offered on those, in the list\'s order');
[$s, $r] = $call('POST', '/api/apps/packages', ipk($tmp, 'org.example.watchface', '1.0.0', [], [], ['phoenix' => ['deviceClasses' => ['watch']]]), $dev['token']);
check($s === 400 && str_contains($r['error'], 'phoenix.deviceClasses') && str_contains($r['error'], 'phone, tablet, desktop'),
      '... a class the list does not have is refused, saying which there are');
// The admin: a kind and a whole feed off per class.
[$s, $r] = $call('POST', '/api/admin/availability', ['off' => ['kinds' => ['legacy' => ['phone']], 'feeds' => ['appmuseum' => ['desktop', 'phone']]]], $admin);
$idx = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
check($s === 200 && $idx['availability']['off'] === ['kinds' => ['legacy' => ['phone']], 'feeds' => ['appmuseum' => ['phone', 'desktop']]]
      && $idx['build'] === $r['publish']['build'],
      'the admin switches classic apps off on phones and the App Museum off on phones and desktops: published in the index');
[$s] = $call('POST', '/api/admin/availability', ['off' => ['kinds' => ['android' => ['phone']]]], $admin);
[$s2] = $call('POST', '/api/admin/availability', ['off' => ['kinds' => ['web' => ['watch']]]], $admin);
[$s3] = $call('POST', '/api/admin/availability', ['off' => []], $dev['token']);
check($s === 400 && $s2 === 400 && $s3 === 403, '... a kind or class the list does not have is refused; only an admin switches');
// The admin: one app's classes and kind.
[$s, $r] = $call('POST', '/api/admin/apps/org.example.sketch/availability', ['deviceClasses' => ['phone'], 'appKind' => 'native'], $admin);
$idx = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
$sketch = array_column($idx['apps'], null, 'id')['org.example.sketch'];
check($s === 200 && $sketch['deviceClasses'] === ['phone'] && $sketch['appKind'] === 'native', 'the admin sets an app\'s classes and kind in place of its package\'s and the assigned one');
[$s, $r] = $call('GET', '/api/admin/availability', null, $admin);
$r = json_decode(json_encode($r), true);   // as the admin page reads it
$listed = array_column($r['apps'], null, 'id')['org.example.sketch'];
check($s === 200 && $listed['packageClasses'] === ['tablet', 'desktop'] && $listed['deviceClassesAdmin'] === ['phone']
      && $listed['appKindAssigned'] === 'web' && $listed['appKindAdmin'] === 'native' && $r['off']['kinds']['legacy'] === ['phone']
      && count($r['appKinds']) === 5 && $r['appKinds'][0]['name'] === 'Phoenix apps',
      'the admin page reads the lists, the switches and each app\'s package, assigned and admin values');
[$s, $r] = $call('POST', '/api/admin/apps/org.example.sketch/availability', ['deviceClasses' => null, 'appKind' => null], $admin);
check($s === 200 && $r['app']['deviceClasses'] === ['tablet', 'desktop'] && $r['app']['appKind'] === 'web', '... and puts the package\'s and the assigned ones back');
[$s] = $call('POST', '/api/admin/apps/org.example.sketch/availability', ['deviceClasses' => []], $admin);
[$s2] = $call('POST', '/api/admin/apps/org.example.sketch/availability', ['appKind' => 'android'], $admin);
check($s === 400 && $s2 === 400, '... an app offered on no class, or a kind the list does not have, is refused');
// From the command line.
$off = $cli(['availability', 'off', 'kind', 'web', 'desktop']);
$on = $cli(['availability', 'on', 'feed', 'appmuseum', 'phone']);
$cls = $cli(['availability', 'app', 'org.example.sketch', 'classes', 'tablet']);
$idx = json_decode((string) file_get_contents("$tmp/data/public/v1/index.json"), true);
check($off === 0 && $on === 0 && $cls === 0 && $idx['availability']['off']['kinds']['web'] === ['desktop']
      && $idx['availability']['off']['feeds']['appmuseum'] === ['desktop']
      && array_column($idx['apps'], null, 'id')['org.example.sketch']['deviceClasses'] === ['tablet'],
      'bin/marketplace.php availability: a kind off, a feed on again, an app\'s classes; each publishes');
check($cli(['availability', 'off', 'kind', 'android', 'phone']) === 1, '... refusing a kind the list does not have');

// ---- The system update feed (served at /updates/, published by the admin API) ----------------
$bundle = str_repeat("\x00\x01raucb", 64);
$q = ['compatible' => 'phoenix-pinephonepro', 'version' => '1.1.0', 'build' => '110', 'notes' => ['Faster cards', 'Share everywhere']];
[$s] = $api->handle('POST', '/api/admin/updates', $bundle, "Bearer {$dev['token']}", $q);
check($s === 403, 'updates: only an admin publishes one');
[$s, $r] = $api->handle('POST', '/api/admin/updates', $bundle, "Bearer $admin", $q);
check($s === 200 && $r['feed']['format'] === 1 && $r['feed']['compatible'] === 'phoenix-pinephonepro' && $r['feed']['channel'] === 'stable'
      && $r['feed']['release']['version'] === '1.1.0' && $r['feed']['release']['build'] === 110
      && $r['feed']['release']['notes'] === ['Faster cards', 'Share everywhere'], 'updates: a release on the stable channel');
$feedFile = getenv('MARKETPLACE_DATA') . '/updates/phoenix-pinephonepro/stable.json';
$onDisk = json_decode((string) @file_get_contents($feedFile), true);
check(is_array($onDisk) && $onDisk['release']['sha256'] === hash('sha256', $bundle) && $onDisk['release']['size'] === strlen($bundle)
      && hash_file('sha256', dirname($feedFile) . '/' . $onDisk['release']['url']) === hash('sha256', $bundle),
      'updates: the feed file and the bundle beside it, as com.palm.update reads them');
[$s, $r] = $api->handle('POST', '/api/admin/updates', $bundle, "Bearer $admin", ['build' => '109'] + $q);
check($s === 400 && str_contains($r['error'], 'higher build number'), 'updates: builds only go up');
[$s, $r] = $api->handle('POST', '/api/admin/updates', $bundle, "Bearer $admin", ['compatible' => '../etc'] + $q);
check($s === 400, 'updates: device types are names, not paths');
[$s, $r] = $api->handle('POST', '/api/admin/updates', '', "Bearer $admin", ['compatible' => 'phoenix-sim', 'version' => '0.2.0', 'build' => '2', 'channel' => 'beta']);
check($s === 200 && $r['feed']['release']['url'] === 'phoenix-sim-0.2.0-2.raucb', "updates: the simulator's stand-in bundle when none is sent");
// The release's notes from the checkout's release notes (the file product.json names).
$product = json_decode((string) file_get_contents(dirname(__DIR__, 3) . '/product.json'), true);
[$s, $r] = $api->handle('POST', '/api/admin/updates', '', "Bearer $admin",
                        ['compatible' => 'phoenix-sim', 'version' => $product['version'], 'build' => '3', 'channel' => 'dev',
                         'releaseNotes' => $product['releaseNotes'], 'notes' => []]);
check($s === 200 && ($r['feed']['release']['releaseNotes']['version'] ?? null) === $product['version']
      && $r['feed']['release']['notes'][0] === $r['feed']['release']['releaseNotes']['summary'],
      'updates: releaseNotes=FILE, the release\'s entry of a notes file in the checkout, and its lines as the notes');
[$s, $r] = $api->handle('POST', '/api/admin/updates', '', "Bearer $admin",
                        ['compatible' => 'phoenix-sim', 'version' => '9.0.0', 'build' => '4', 'channel' => 'dev', 'releaseNotes' => '../product.json']);
[$s2, $r2] = $api->handle('POST', '/api/admin/updates', '', "Bearer $admin",
                          ['compatible' => 'phoenix-sim', 'version' => '9.0.0', 'build' => '4', 'channel' => 'dev', 'releaseNotes' => $product['releaseNotes']]);
check($s === 400 && str_contains($r['error'], 'at the top of the checkout') && $s2 === 400 && str_contains($r2['error'], 'has no notes for 9.0.0'),
      '... only a file at the top of the checkout, which has the version\'s notes');
[$s, $r] = $call('GET', '/api/updates');
check($s === 200 && array_map(fn ($f) => $f['compatible'] . '/' . $f['channel'], $r['feeds']) === ['phoenix-pinephonepro/stable', 'phoenix-sim/beta', 'phoenix-sim/dev'],
      'updates: GET /api/updates lists every channel');
[$s, $r] = $call('POST', '/api/admin/updates/withdraw', ['compatible' => 'phoenix-pinephonepro', 'channel' => 'stable'], $admin);
check($s === 200 && $r['feed']['release'] === null && $r['feed']['withdrawn']['build'] === 110, 'updates: withdrawn');

// The router serves it (PHP's built-in server, as bin/serve.sh runs it).
$port = 18000 + random_int(0, 999);
$server = serve(["127.0.0.1:$port", __DIR__ . '/../public/router.php'],
                ['MARKETPLACE_DATA' => getenv('MARKETPLACE_DATA'), 'PATH' => getenv('PATH')] + (getenv('PHOENIX_TEST_RUN') ? ['PHOENIX_TEST_RUN' => getenv('PHOENIX_TEST_RUN')] : []));
$get = function (string $path) use ($port): ?string {
    for ($i = 0; $i < 50; $i++) {
        $r = @file_get_contents("http://127.0.0.1:$port$path");
        if ($r !== false || (isset($http_response_header[0]) && str_contains($http_response_header[0], '404'))) return $r === false ? null : $r;
        usleep(100000);
    }
    return null;
};
$served = json_decode((string) $get('/updates/phoenix-sim/beta.json'), true);
check(is_array($served) && $served['release']['build'] === 2, 'updates: the router serves /updates/<compatible>/<channel>.json');
check($get('/updates/phoenix-sim/phoenix-sim-0.2.0-2.raucb') === "[update]\ncompatible=phoenix-sim\nversion=0.2.0\nbuild=2\n", 'updates: and its bundle');
check($get('/updates/../marketplace.sqlite') === null && $get('/updates/') === null, 'updates: nothing outside the feed');
proc_terminate($server);

exec('rm -rf ' . escapeshellarg($tmp));
echo $failures ? "\n$failures failed\n" : "\nall passed\n";
exit($failures ? 1 : 0);
