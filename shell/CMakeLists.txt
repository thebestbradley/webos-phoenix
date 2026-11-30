# Copyright (c) 2026 webOS Phoenix contributors
# SPDX-License-Identifier: Apache-2.0

cmake_minimum_required(VERSION 3.16)
project(phoenix-shell VERSION 0.1.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_AUTOMOC ON)

option(PHOENIX_BUILD_SIM "Build the desktop simulator" ON)

include(GNUInstallDirs)
set(PHOENIX_DATA_DIR "${CMAKE_INSTALL_DATADIR}/phoenix" CACHE STRING "Install location of QML and assets")

# Qt 6.8, the LTS release a device's webOS OSE image ships (meta-qt6,
# scarthgap: docs/HARDWARE.md), is the oldest; the simulator's is 6.11.3
# (./phoenix; its Qt WebEngine is the newest Qt has, Chromium 140 with
# security fixes to 153), and CI builds with both.
set(PHOENIX_QT_MIN 6.8)
find_package(Qt6 ${PHOENIX_QT_MIN} QUIET COMPONENTS Gui Qml Quick)
if(NOT Qt6_FOUND)
    # Older Qts are refused: Ubuntu 24.04's own Qt 6.4, for one, aborts as
    # soon as it draws styled text with the colour emoji font (QFontEngineFT,
    # fixed in Qt 6.5).
    list(REMOVE_DUPLICATES Qt6_CONSIDERED_VERSIONS)
    string(REPLACE ";" ", " _qt_found "${Qt6_CONSIDERED_VERSIONS}")
    if(NOT _qt_found)
        set(_qt_found "none")
    endif()
    message(FATAL_ERROR "Qt ${PHOENIX_QT_MIN} or newer is needed (found: ${_qt_found}). "
                        "Pass its location, e.g. -DCMAKE_PREFIX_PATH=/opt/Qt/6.11.3/gcc_64 (scripts/linux-setup.sh "
                        "installs it there) or -DCMAKE_PREFIX_PATH=\"$(brew --prefix qt)\" on a Mac.")
endif()

# Compiled QML modules (Phoenix.Native) are written here, beside the source
# QML the simulator loads, and installed next to the QML on the device.
set(PHOENIX_QML_BUILD_DIR "${CMAKE_CURRENT_BINARY_DIR}/qml")
add_subdirectory(native)
# The assistant's wake word spotter (phoenix-wakeword, wakeword-test), run by
# the shell's Dictation; libvosk and its model are found at run time.
add_subdirectory(../services/wakeword ${CMAKE_CURRENT_BINARY_DIR}/services-wakeword)
# The Assistant's voice, Kitten TTS (phoenix-tts, tts-test), run by the
# shell's Speech and the device's org.webosphoenix.tts; ONNX Runtime and the
# model are found at run time.
add_subdirectory(../services/tts ${CMAKE_CURRENT_BINARY_DIR}/services-tts)
# The keyboard as a device's input method (GAPS V5): the Maliit plugin
# around the same keyboard QML, built here against the stand-in Maliit API
# with its tests (build/keyboard/keyboard-test); meta-phoenix's
# phoenix-keyboard recipe builds it for a device against the real one.
option(PHOENIX_BUILD_KEYBOARD "Build the Maliit keyboard plugin (services/keyboard)" ON)
if(PHOENIX_BUILD_KEYBOARD)
    add_subdirectory(../services/keyboard ${CMAKE_CURRENT_BINARY_DIR}/keyboard)
endif()

if(PHOENIX_BUILD_SIM)
    # Qt WebEngine runs the web apps (original webOS apps, Settings, ...).
    # Without it the simulator still runs, with placeholder apps only.
    find_package(Qt6 ${PHOENIX_QT_MIN} QUIET COMPONENTS WebEngineQuick)
    # The Terminal's PTY core (and its tests, pty-test), shared with the
    # device's org.webosphoenix.pty service.
    add_subdirectory(../services/pty ${CMAKE_CURRENT_BINARY_DIR}/pty)
    # phoenix-devices' logic and its tests (devices-test): the device's
    # com.palm.display, .keys, .vibrate and .ambientLightSensor. Linux only:
    # it reads the kernel's evdev, sysfs, inotify and uevents, which macOS
    # does not have. The simulator does not use it (DeviceServices.qml
    # simulates the hardware), so a Mac build simply leaves it out.
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        add_subdirectory(../services/devices ${CMAKE_CURRENT_BINARY_DIR}/devices)
        # The Assistant's llama-server ends with its service (build/pdeath/phoenix-pdeath).
        add_subdirectory(../services/pdeath ${CMAKE_CURRENT_BINARY_DIR}/pdeath)
    endif()
    # Widgets: the window's menu bar (the global one on macOS) and toolbar
    # (SimChrome).
    find_package(Qt6 ${PHOENIX_QT_MIN} REQUIRED COMPONENTS Widgets)
    add_executable(phoenix-sim sim/main.cpp sim/rootfs.cpp sim/rootfs.h sim/simfonts.cpp sim/simfonts.h sim/simsettings.h sim/simprocess.h sim/simnova.h sim/simpty.cpp sim/simpty.h sim/siminstaller.cpp sim/siminstaller.h sim/simsnapshots.cpp sim/simsnapshots.h
                               sim/simchrome.cpp sim/simchrome.h sim/simdevices.h sim/simlaunch.h sim/siminstances.cpp sim/siminstances.h
                               sim/simkeycapture.cpp sim/simkeycapture.h)
    # Network: the other simulators' sockets (SimInstances, QLocalSocket).
    find_package(Qt6 ${PHOENIX_QT_MIN} REQUIRED COMPONENTS Network)
    target_link_libraries(phoenix-sim PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Widgets Qt6::Network phoenix-pty-core)
    # X11: Window > Simulators asks the window manager, as a pager does, to
    # bring the simulator chosen forward (simchrome.cpp). libxcb's headers
    # come with the OpenGL ones Qt asks for (libgl-dev); without them the
    # simulator chosen only raises itself.
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        find_package(PkgConfig QUIET)
        if(PkgConfig_FOUND)
            pkg_check_modules(PHOENIX_XCB QUIET IMPORTED_TARGET xcb)
        endif()
    endif()
    # --device ID: the first targets' profiles and the device.json each
    # image installs (meta-phoenix's phoenix-device-config), compiled in
    # (sim/simdevices.h; docs/HARDWARE.md, "Device profiles").
    set(_phoenix_device_files "${CMAKE_CURRENT_SOURCE_DIR}/../meta-phoenix/recipes-phoenix/phoenix-device-config/files")
    qt_add_resources(phoenix-sim "sim-devices" PREFIX "/devices" BASE "${_phoenix_device_files}" FILES
        "${_phoenix_device_files}/device-profiles.json"
        "${_phoenix_device_files}/clicks-communicator/device.json"
        "${_phoenix_device_files}/minimal-phone-2/device.json"
        "${_phoenix_device_files}/fairphone-fp6/device.json"
        "${_phoenix_device_files}/ayn-odin2portal/device.json"
        "${_phoenix_device_files}/pinephonepro/device.json"
        "${_phoenix_device_files}/pinetab2/device.json"
        "${_phoenix_device_files}/rpi-touch-display-2/device.json")
    # The toolbar's icons (SVG: drawn with Qt's SVG icon engine where it is
    # installed, else the toolbar shows their names).
    qt_add_resources(phoenix-sim "sim-icons" PREFIX "/sim" BASE sim FILES
        sim/icons/power.svg sim/icons/home.svg sim/icons/back.svg sim/icons/rotate-left.svg
        sim/icons/rotate-right.svg sim/icons/screenshot.svg sim/icons/call.svg sim/icons/message.svg
        sim/icons/notification.svg sim/icons/battery.svg sim/icons/charger.svg sim/icons/touchstone.svg
        sim/icons/phone.svg sim/icons/tablet.svg sim/icons/volume-up.svg sim/icons/volume-down.svg
        sim/icons/ringer.svg sim/icons/keyboard.svg sim/icons/keyboard-show.svg sim/icons/keyboard-hide.svg)
    if(APPLE)
        # Its name in the menu bar's application menu and About box: an
        # Info.plist in the program itself (it is not an .app bundle).
        target_link_options(phoenix-sim PRIVATE "LINKER:-sectcreate,__TEXT,__info_plist,${CMAKE_CURRENT_SOURCE_DIR}/sim/Info.plist")
        # What AppKit says of the menu bar, for --check-chrome (CI); Device >
        # Capture Keyboard's event tap (ApplicationServices: CGEventTap, the
        # Accessibility check).
        enable_language(OBJCXX)
        target_sources(phoenix-sim PRIVATE sim/simmac.mm sim/simmac.h sim/simkeycapture_mac.mm)
        target_link_libraries(phoenix-sim PRIVATE "-framework AppKit" "-framework ApplicationServices")
    endif()
    if(TARGET Qt6::WebEngineQuick)
        # Network: the pages' HTTP proxy (RootfsSchemeHandler, /__phoenix/proxy).
        find_package(Qt6 ${PHOENIX_QT_MIN} REQUIRED COMPONENTS Network)
        target_link_libraries(phoenix-sim PRIVATE Qt6::WebEngineQuick Qt6::Network)
        target_sources(phoenix-sim PRIVATE sim/simbrowser.cpp sim/simbrowser.h sim/contentfilter.h sim/useragent.cpp sim/useragent.h
                                           sim/simdropshare.cpp sim/simdropshare.h
                                           sim/simmarketplace.cpp sim/simmarketplace.h
                                           sim/simtcp.cpp sim/simtcp.h)
        target_compile_definitions(phoenix-sim PRIVATE PHOENIX_HAVE_WEBENGINE)
        message(STATUS "phoenix-sim: web apps enabled (Qt WebEngine found)")
    else()
        message(WARNING "phoenix-sim: Qt WebEngine not found; web apps disabled")
    endif()
    # Run straight from the build tree against the source QML and apps.
    get_filename_component(PHOENIX_REPO_DIR "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
    # The keyboard's dictation, without a microphone (CI: build/dictation-test).
    add_executable(dictation-test native/dictation_test.cpp native/dictation.cpp native/dictation.h native/childprocess.h)
    target_link_libraries(dictation-test PRIVATE Qt6::Core Qt6::Qml)
    target_compile_definitions(dictation-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    # The Assistant's on-device model runner and speech (CI: build/localmodels-test).
    find_package(Qt6 ${PHOENIX_QT_MIN} REQUIRED COMPONENTS Network)
    add_executable(localmodels-test native/localmodels_test.cpp native/localmodels.cpp native/localmodels.h native/speech.cpp native/speech.h)
    target_link_libraries(localmodels-test PRIVATE Qt6::Core Qt6::Network Qt6::Qml)
    target_compile_definitions(localmodels-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    # Which renderers draw on the CPU, where the shell's blur steps down
    # (RenderInfo; CI: build/renderinfo-test).
    # Qt6::GuiPrivate (QRhi's headers) is a package of its own from Qt 6.9; a find_package in
    # native/ does not reach this directory (imported targets are the finding directory's).
    if(Qt6_VERSION VERSION_GREATER_EQUAL 6.9)
        find_package(Qt6 REQUIRED COMPONENTS GuiPrivate)
    endif()
    add_executable(renderinfo-test native/renderinfo_test.cpp native/renderinfo.cpp native/renderinfo.h)
    target_link_libraries(renderinfo-test PRIVATE Qt6::Gui Qt6::GuiPrivate Qt6::Quick Qt6::Qml)
    # phoenix-sim's installed apps, without a window (CI: build/siminstaller-test).
    add_executable(siminstaller-test sim/siminstaller_test.cpp sim/rootfs.cpp sim/rootfs.h sim/siminstaller.cpp sim/siminstaller.h)
    target_link_libraries(siminstaller-test PRIVATE Qt6::Core)
    target_compile_definitions(siminstaller-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    # --launch's values, an app id or appId:{json} (CI: build/simlaunch-test).
    add_executable(simlaunch-test sim/simlaunch_test.cpp sim/simlaunch.h)
    target_link_libraries(simlaunch-test PRIVATE Qt6::Core)
    # The menu bar around the screen, its Window menu's cards, with the
    # screen off too (CI: QT_QPA_PLATFORM=offscreen build/simchrome-test).
    find_package(Qt6 ${PHOENIX_QT_MIN} REQUIRED COMPONENTS Test)
    add_executable(simchrome-test sim/simchrome_test.cpp sim/simchrome.cpp sim/simchrome.h sim/siminstances.cpp sim/siminstances.h
                                  sim/simkeycapture.cpp sim/simkeycapture.h)
    target_link_libraries(simchrome-test PRIVATE Qt6::Gui Qt6::Qml Qt6::Quick Qt6::Widgets Qt6::Network Qt6::Test)
    target_compile_definitions(simchrome-test PRIVATE PHOENIX_QML_BUILD_DIR="${PHOENIX_QML_BUILD_DIR}" PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    # Its stand-in for sim.qml imports Phoenix.Native (UserActivity).
    add_dependencies(simchrome-test phoenix-native)
    # Device > Capture Keyboard's chord, on and off, and letting go (CI:
    # QT_QPA_PLATFORM=offscreen build/simkeycapture-test).
    add_executable(simkeycapture-test sim/simkeycapture_test.cpp sim/simkeycapture.cpp sim/simkeycapture.h)
    target_link_libraries(simkeycapture-test PRIVATE Qt6::Gui)
    if(APPLE)
        target_sources(simchrome-test PRIVATE sim/simmac.mm sim/simmac.h sim/simkeycapture_mac.mm)
        target_link_libraries(simchrome-test PRIVATE "-framework AppKit" "-framework ApplicationServices")
        target_sources(simkeycapture-test PRIVATE sim/simkeycapture_mac.mm)
        target_link_libraries(simkeycapture-test PRIVATE "-framework AppKit" "-framework ApplicationServices")
    endif()
    if(PHOENIX_XCB_FOUND)
        foreach(_target phoenix-sim simchrome-test)
            target_link_libraries(${_target} PRIVATE PkgConfig::PHOENIX_XCB)
            target_compile_definitions(${_target} PRIVATE PHOENIX_HAVE_XCB)
        endforeach()
    endif()
    # The simulators' registry, in one process and across two (CI:
    # build/siminstances-test).
    add_executable(siminstances-test sim/siminstances_test.cpp sim/siminstances.cpp sim/siminstances.h)
    target_link_libraries(siminstances-test PRIVATE Qt6::Core Qt6::Network)
    # The colour emoji font's fontconfig setup (CI: build/simfonts-test).
    if(CMAKE_SYSTEM_NAME STREQUAL "Linux")
        add_executable(simfonts-test sim/simfonts_test.cpp sim/simfonts.cpp sim/simfonts.h)
        target_link_libraries(simfonts-test PRIVATE Qt6::Gui)
        target_compile_definitions(simfonts-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    endif()
    # The browser's content blocker and DropShare's server (CI: build/simnet-test).
    add_executable(simnet-test sim/simnet_test.cpp sim/contentfilter.h sim/simdropshare.cpp sim/simdropshare.h)
    target_link_libraries(simnet-test PRIVATE Qt6::Core Qt6::Network)
    target_compile_definitions(simnet-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    # The user agent and client hints every page is shown with, and Chrome's
    # version on its release cadence (CI: build/useragent-test).
    add_executable(useragent-test sim/useragent_test.cpp sim/useragent.cpp sim/useragent.h)
    target_link_libraries(useragent-test PRIVATE Qt6::Core)
    # The Marketplace's catalog service started, stopped and failing, with
    # a stand-in serve.sh, and the one catalog every simulator shares, with
    # the checkout's serve.sh and a stand-in PHP (CI: build/simmarketplace-test).
    add_executable(simmarketplace-test sim/simmarketplace_test.cpp sim/simmarketplace.cpp sim/simmarketplace.h
                                       sim/siminstances.cpp sim/siminstances.h)
    target_link_libraries(simmarketplace-test PRIVATE Qt6::Core Qt6::Network)
    # The shared catalog's half runs the checkout's own server/marketplace/bin/serve.sh.
    # SIMMARKETPLACE_TEST: SimMarketplace takes the test's switch for running a simulator as on a Mac (no parent-death signal).
    target_compile_definitions(simmarketplace-test PRIVATE PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}" SIMMARKETPLACE_TEST)
    target_compile_definitions(phoenix-sim PRIVATE
        PHOENIX_QML_DIR="${CMAKE_CURRENT_SOURCE_DIR}/qml"
        PHOENIX_QML_BUILD_DIR="${PHOENIX_QML_BUILD_DIR}"
        PHOENIX_REPO_DIR="${PHOENIX_REPO_DIR}")
    install(TARGETS phoenix-sim RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
endif()

# Phoenix web apps (React + TypeScript in ../apps): `npm ci` when the lock
# file changes or node_modules is missing, then `npm run build` when a file
# in apps/ changed since it last ran (cmake/run-if-changed.sh), writing apps/<name>/dist/
# where phoenix-sim and tools/serve-rootfs.py pick them up. Needs Node.js 22
# or 24 (LTS); 20.19+ also works.
# Off by default for device builds (meta-phoenix sets PHOENIX_BUILD_SIM=OFF).
option(PHOENIX_BUILD_APPS "Build the web apps in apps/ with npm" ${PHOENIX_BUILD_SIM})
if(PHOENIX_BUILD_APPS)
    get_filename_component(PHOENIX_APPS_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../apps" ABSOLUTE)
    find_program(PHOENIX_NPM npm)
    if(PHOENIX_NPM AND EXISTS "${PHOENIX_APPS_DIR}/package.json")
        # The stamp is npm's own record of the install, inside node_modules:
        # when node_modules is deleted (or was never installed) it is
        # missing, so `npm ci` runs again, not only when the lock changes.
        set(_npm_stamp "${PHOENIX_APPS_DIR}/node_modules/.package-lock.json")
        add_custom_command(
            OUTPUT "${_npm_stamp}"
            COMMAND "${PHOENIX_NPM}" ci --no-audit --no-fund
            COMMAND "${CMAKE_COMMAND}" -E touch "${_npm_stamp}"
            DEPENDS "${PHOENIX_APPS_DIR}/package.json" "${PHOENIX_APPS_DIR}/package-lock.json"
            WORKING_DIRECTORY "${PHOENIX_APPS_DIR}"
            COMMENT "Installing web app dependencies (npm ci in apps/)"
            USES_TERMINAL VERBATIM)
        set(_if_changed sh "${CMAKE_CURRENT_SOURCE_DIR}/cmake/run-if-changed.sh")
        add_custom_target(phoenix-apps ALL
            COMMAND ${_if_changed} "${CMAKE_CURRENT_BINARY_DIR}/apps-built.stamp" "${PHOENIX_APPS_DIR}"
                    "${PHOENIX_NPM}" run build
            DEPENDS "${_npm_stamp}"
            WORKING_DIRECTORY "${PHOENIX_APPS_DIR}"
            COMMENT "Building the web apps (npm run build in apps/)"
            USES_TERMINAL VERBATIM)
        message(STATUS "phoenix-apps: web apps will be built with ${PHOENIX_NPM}")

        # The Enact demos are npm projects of their own (Enact's CLI needs
        # the app's packages in its own node_modules; apps/enact-notes-*/
        # README.md). They take @phoenix/notes-core and the Phoenix service
        # plugin (@phoenix/sdk, react, enact) as built by phoenix-apps
        # (shared/notes-core/lib, shared/*/dist), copied in by their `npm ci`,
        # which runs again when the lock or those packages' sources change.
        #
        # Enact's CLI only runs on Node's supported lines (20.12+, 22, 24+),
        # not on odd-numbered releases such as 23. With another Node the
        # demos are left out, with a warning, rather than failing the build.
        set(_enact_node_ok FALSE)
        find_program(PHOENIX_NODE node)
        if(PHOENIX_NODE)
            execute_process(COMMAND "${PHOENIX_NODE}" --version
                            OUTPUT_VARIABLE _node_version OUTPUT_STRIP_TRAILING_WHITESPACE)
            if(_node_version MATCHES "^v([0-9]+)\\.([0-9]+)")
                set(_node_major "${CMAKE_MATCH_1}")
                set(_node_minor "${CMAKE_MATCH_2}")
                if((_node_major EQUAL 20 AND _node_minor GREATER_EQUAL 12) OR _node_major EQUAL 22
                   OR _node_major GREATER_EQUAL 24)
                    set(_enact_node_ok TRUE)
                endif()
            endif()
        endif()
        set(_enact_apps enact-notes-limestone enact-notes-agate)
        if(NOT _enact_node_ok)
            set(_enact_apps "")
            message(WARNING "phoenix-apps: Node.js ${_node_version} is not one Enact's CLI supports "
                            "(20.12+, 22 or 24+), so the Enact demos (apps/enact-notes-*) are not built. "
                            "Install Node.js 22 or 24 LTS (macOS: `brew install node@22`), then run cmake again.")
        endif()
        file(GLOB _notes_core_src CONFIGURE_DEPENDS "${PHOENIX_APPS_DIR}/shared/notes-core/src/*.ts"
             "${PHOENIX_APPS_DIR}/shared/sdk/src/*.ts" "${PHOENIX_APPS_DIR}/shared/react/src/*.ts"
             "${PHOENIX_APPS_DIR}/shared/enact/src/*.ts")
        foreach(_enact_app IN LISTS _enact_apps)
            set(_dir "${PHOENIX_APPS_DIR}/${_enact_app}")
            set(_stamp "${_dir}/node_modules/.package-lock.json")
            add_custom_command(
                OUTPUT "${_stamp}"
                COMMAND "${PHOENIX_NPM}" ci --no-audit --no-fund
                COMMAND "${CMAKE_COMMAND}" -E touch "${_stamp}"
                DEPENDS "${_dir}/package.json" "${_dir}/package-lock.json" ${_notes_core_src}
                WORKING_DIRECTORY "${_dir}"
                COMMENT "Installing ${_enact_app} dependencies (npm ci)"
                USES_TERMINAL VERBATIM)
            add_custom_target(phoenix-${_enact_app} ALL
                COMMAND ${_if_changed} "${CMAKE_CURRENT_BINARY_DIR}/${_enact_app}-built.stamp" "${_dir}"
                        "${PHOENIX_NPM}" run build
                DEPENDS "${_stamp}"
                WORKING_DIRECTORY "${_dir}"
                COMMENT "Building ${_enact_app} (enact pack)"
                USES_TERMINAL VERBATIM)
            # notes-core's lib/ and the plugin's dist/ must be built before `npm ci` copies them in.
            add_dependencies(phoenix-${_enact_app} phoenix-apps)
        endforeach()
    else()
        message(WARNING "phoenix-apps: npm not found; the Phoenix web apps (Settings, ...) will not be "
                        "built. Install Node.js 20+ or run `npm ci && npm run build` in apps/ yourself.")
    endif()

    # The Flutter demo (apps/flutter-notes) is a Flutter web build, made
    # when the Flutter SDK is installed (optional; its README.md) and again
    # when its sources change. The Ionic demo is one of the web apps above.
    # find_program caches what it finds; a Flutter since removed (or a
    # dangling Homebrew link) would stay in the cache and fail the build.
    if(PHOENIX_FLUTTER AND NOT EXISTS "${PHOENIX_FLUTTER}")
        unset(PHOENIX_FLUTTER CACHE)
    endif()
    find_program(PHOENIX_FLUTTER flutter)
    if(PHOENIX_FLUTTER)
        set(_flutter_dir "${PHOENIX_APPS_DIR}/flutter-notes")
        file(GLOB_RECURSE _flutter_src CONFIGURE_DEPENDS
             "${_flutter_dir}/lib/*.dart" "${_flutter_dir}/web/*" "${_flutter_dir}/fonts/*.ttf"
             "${PHOENIX_APPS_DIR}/shared/phoenix_services/lib/*.dart")
        add_custom_command(
            OUTPUT "${_flutter_dir}/dist/main.dart.js"
            COMMAND "${CMAKE_COMMAND}" -E env "FLUTTER=${PHOENIX_FLUTTER}" sh tool/build.sh
            DEPENDS ${_flutter_src} "${_flutter_dir}/pubspec.yaml" "${_flutter_dir}/pubspec.lock"
                    "${_flutter_dir}/tool/build.sh"
            WORKING_DIRECTORY "${_flutter_dir}"
            COMMENT "Building flutter-notes (flutter build web)"
            USES_TERMINAL VERBATIM)
        add_custom_target(phoenix-flutter-notes ALL DEPENDS "${_flutter_dir}/dist/main.dart.js")
        message(STATUS "phoenix-apps: the Flutter demo will be built with ${PHOENIX_FLUTTER}")
    else()
        message(STATUS "phoenix-apps: Flutter not found, so the Flutter demo (apps/flutter-notes) is not "
                       "built; the rest is. To build it, install Flutter (apps/flutter-notes/README.md).")
    endif()
endif()

# QML modules and the Open webOS artwork keep their relative layout, so
# Theme.asset() resolves the same way in the tree and on the device.
install(DIRECTORY qml/ DESTINATION ${PHOENIX_DATA_DIR}/qml)
# The OSE services the device shell calls beyond luna-surfacemanager's own
# groups (its client permissions): Wi-Fi, Bluetooth, the preferences,
# audiod's playSound, bootd (LsmSystemStatus, LsmWindowSource, PhoenixViewsRoot).
install(FILES sysbus/com.webos.surfacemanager.phoenix.perm.json
        DESTINATION ${CMAKE_INSTALL_DATADIR}/luna-service2/client-permissions.d)
install(DIRECTORY assets/ DESTINATION ${PHOENIX_DATA_DIR}/assets
        PATTERN "noto-color-emoji" EXCLUDE)
# The Prelude stand-in, where the web apps find it too
# (runtime/phoenix-runtime.js aliasPreludeFonts).
install(DIRECTORY assets/fonts/open-sans/ DESTINATION ${CMAKE_INSTALL_DATADIR}/fonts/open-sans
        FILES_MATCHING PATTERN "*.ttf")
# The colour emoji font (10 MB) once, in the system's fonts where the web
# runtime finds it through fontconfig; the shell's assets link to it.
install(DIRECTORY assets/fonts/noto-color-emoji/ DESTINATION ${CMAKE_INSTALL_DATADIR}/fonts/noto-color-emoji
        PATTERN "*.conf" EXCLUDE)
# ...and after the text fonts in fontconfig's order.
install(FILES assets/fonts/noto-color-emoji/50-phoenix-emoji.conf DESTINATION ${CMAKE_INSTALL_SYSCONFDIR}/fonts/conf.d)
install(CODE "file(CREATE_LINK ../../../fonts/noto-color-emoji
    \"\$ENV{DESTDIR}\${CMAKE_INSTALL_PREFIX}/${PHOENIX_DATA_DIR}/assets/fonts/noto-color-emoji\" SYMBOLIC)")
