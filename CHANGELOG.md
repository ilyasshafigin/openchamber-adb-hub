# Changelog

## [0.8.0]

### Added

- Capture Logcat without selecting an app via **Device logs** or **Simulator logs**.
- Filter by exact package name with `package:` when the package is known.

### Changed

- Use a compact main panel with inline device and app selection; show Wi-Fi and ADB controls beside the expanded device list.
- Add separate **Screenshot**, **Install APK**, and **Deep Links** entry points. **Screenshot** captures immediately; **Clear data** and **Uninstall** are separate from **Launch**, **Force stop**, and **Restart**, with existing confirmations.
- Use a unified panel style and compact **Logcat** header. Explicitly switching devices clears the app selection and stops a capture on the previous device without clearing its buffer or starting one on the new device. **Clear app selection** clears only the app selection, leaving the device selected and not changing app data or Logcat capture.

### Fixed

- Avoid repeating the serial in the selected-device label for Android Simulator.

## [0.7.1]

### Changed

- Remove **More** from **Logcat**. Favorite filters are always visible and move below the search field on narrow panels. **Start** and **Stop** stay on the left; scrolling, clearing, and copying controls are grouped on the right and wrap below when needed.

## [0.7.0]

### Added

- Use **Let Android choose** in **Deep Links** to open a link on the selected device without choosing an app first. **Open in app** still targets the saved app and never falls back to another handler.

### Changed

- Put **Refresh** beside the **Target** heading and collapse the device and app picker under **Change** when a target is already saved. Move Wi-Fi and ADB recovery controls to **Connection settings**.
- Group app controls separately from **Device tools** and **Logcat**. The groups sit side by side on wide panels and stack at full width on narrow panels. When the selected device differs from the saved app target, show which device app controls and each Deep Links action will use.
- Group destructive actions under **Clear data & uninstall**, keeping the existing target confirmation.

## [0.6.0]

### Added

- Warn before installing an APK on Android Simulator that it replaces the currently installed third-party app, even if their application IDs differ.

### Fixed

- Explain that **App details** and **Permissions** are unavailable over ADB on Android Simulator instead of offering to retry.
- Show a single project-context message in **Work Status → ADB** when no project can be identified, instead of disabled controls and a misleading Refresh prompt.

## [0.5.0]

### Added

- Detect Android Simulator sessions launched with `--adb` and support Logcat for the current app process on Android Simulator 0.42.0 or later.
- Add **Clear** to remove the screenshot preview.

### Changed

- Confirm APK replacement on physical devices and standard Android emulators when the same package is already installed. Android Simulator installs do not show this confirmation.
- Move **Copy PNG** above the screenshot preview, beside **Clear**.

## [0.4.1]

### Added

- Enable the ADB Hub panel on mobile.

## [0.4.0]

### Added

- Pair and connect Android devices over Wi-Fi.

### Fixed

- Bind protected ADB actions to a snapshot of the selected device transport.

## [0.3.0]

### Added

- Add ADB recovery controls for restarting the ADB server and reconnecting offline devices.

## [0.2.0]

### Added

- App lifecycle controls, app details and permissions, and deep links.
- Project apps and Work Status actions, APK installation, and filtered Logcat.
- Screenshot capture with macOS clipboard copying.
