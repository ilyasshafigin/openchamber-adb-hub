# ADB Hub for OpenChamber

[Русский](README.ru.md) | English

ADB Hub lets you launch, force-stop, and restart Android apps, inspect app details and permissions, open links in a selected app, install APKs, capture screenshots, and view Logcat for an app or an entire device. It requires OpenChamber 2.8.0 or newer, Android Platform Tools (`adb`) on the OpenChamber host, and an Android device or emulator. For Wi-Fi setup, see [Connect over Wi-Fi](#connect-over-wi-fi).

<a href="assets/adb-hub.png"><img src="assets/adb-hub.png" width="680" alt="ADB Hub panel open with device and app lists"></a>

Demo data.

## Install

In **Settings → Extensions**, add ADB Hub using this repository URL:

<https://github.com/ilyasshafigin/openchamber-extension-adb-hub>

To install from a local checkout instead, add the extension directory—the folder containing `package.json`—in **Settings → Extensions**. Confirm the local service launch and requested permissions.

If you are moving an existing ADB Hub installation, choose **Replace** for that extension and approve its permissions again.

ADB commands run on the OpenChamber host, not on the device running the OpenChamber client. The Android device or emulator must be reachable from that host and authorized for ADB. The service requests permission to execute `adb` and `osascript`; the latter is used to copy a captured PNG to the host computer's clipboard on macOS.

## Use ADB Hub

- Open **ADB Hub** to see the current device and, when selected, its app. Select the target row on the main screen to expand the device and installed-app lists. **Refresh**, next to the target, rescans connected devices and installed apps. It is always shown but can be temporarily disabled while work is in progress.
- Explicitly choosing a different connected device saves that device in the current profile/project context and clears the previously selected app. **Work Status → ADB** no longer uses that old app; app actions remain unavailable until you choose an installed app on the new device. Choosing the already selected device has no effect. The complete device-and-app target is established only after you choose an installed app.
- With an app selected, **Clear app selection** appears below the app list. It clears only the app selection, leaving the device selected; **Work Status** no longer uses that app. It does not change app data or the Logcat capture.
- The saved selection is scoped to the current OpenChamber profile and project context, shared by sessions and worktrees of the same registered project. The selected device can be saved without an app; a complete device-and-app target remains saved while its device is disconnected. Switching projects, **Refresh**, and returning from another screen do not count as an explicit device change.
- With the device list expanded, **Connect over Wi-Fi** and **Restart ADB server** are available beside it. Restart ADB server is available even when no devices are listed. After confirmation, it runs `adb kill-server` and `adb start-server` on the OpenChamber host, then rescans. Restarting the server can interrupt Logcat and other ADB operations, including ones outside OpenChamber.
- When an offline device is present, **Reconnect offline** is also available beside the expanded device list. It runs `adb reconnect offline` for offline and unauthorized connections globally, not just one device, then rescans. An unauthorized device still requires authorization on the device. The saved selection is preserved; this does not guarantee reconnection, including for wireless devices.
- The main panel shows the app version and version code. **App details** lists the minimum and target SDK levels and the activities, services, receivers, and providers reported by Android. Older devices may not return a component list. Android Simulator does not expose these app details over ADB.
- **Clear data** and **Uninstall** are separate from the launch controls. Before confirming, check the package, device, and Android user. Clearing data removes that app's data for the selected user; uninstalling removes the app and its data for that user. If the Android user or ADB transport changes, or you restart the ADB server from ADB Hub, start the action again and review the target. Neither action changes the saved target, project configuration, or source of an active Logcat capture.
- **Deep Links** opens a separate screen. **Open in app** sends an HTTP(S) or custom-scheme link to the app target on the selected device; it does not fall back to another app if that package cannot handle the link. **Let Android choose** sends the link to the selected online device without requiring a saved app target; Android may open a matching app or show a chooser according to its own behavior. Neither action saves the link.

### Connect over Wi-Fi

ADB Hub can pair and connect an Android device over Wi-Fi using **Connect over Wi-Fi** beside the expanded device list. Android Platform Tools (`adb`) still need to be installed on the OpenChamber host, but you do not need to run `adb` yourself or use a terminal or Android Studio.

The phone must be reachable from the OpenChamber host. Being on the same network as a remote OpenChamber client is not enough if the phone cannot be reached from the host.

For a new pairing on Android 11 or later:

1. Enable **Wireless debugging** on the phone and choose **Pair device with pairing code**.
2. In ADB Hub, expand the target row and select **Connect over Wi-Fi**. Enter the pairing IP address and port shown by Android, along with the six-digit pairing code, then select **Pair with code**.
3. After pairing, ADB on the OpenChamber host may connect to the phone automatically. If it does not, follow the manual connection steps below.

If the phone did not connect automatically after pairing, or was paired earlier but was not discovered, select **Connect by address**, enter the IP address and port from the main **Wireless debugging** screen, and select **Connect**. This connection port is different from the pairing port. ADB handles automatic discovery and connection; it can fail, for example if the network blocks mDNS. Pairing or connecting here does not guarantee automatic reconnection later.

### Permissions

Open **Permissions** in the main panel to see permissions requested by the selected app and their recorded grant state for the current Android user. **Grant** and **Revoke** are available only when ADB Hub can verify that the runtime permission is changeable; each action asks you to confirm the app, device, and user. **Unknown** does not mean denied. Use **Open system settings** for permissions ADB Hub cannot change. Other Android controls can still affect access.

ADB Hub cannot read or manage app permissions on Android Simulator over ADB.

### Device tools

The main screen has separate **Screenshot** and **Install APK** buttons in **Device tools**. These tools use the selected online device and do not require an app selection:

- **Screenshot** opens a screen and immediately captures one frame. The preview screen provides **Clear** and **Capture screenshot** to capture again; **Copy PNG** is available when the capture can be copied. The panel does not offer saving or downloading the image. Protected Android content may appear blank. **Copy PNG** puts the latest capture on the macOS clipboard of the computer running the OpenChamber service. For copying, the service temporarily writes the PNG to disk and removes the temporary file after the copy attempt. This requires the `osascript` permission. Capture again if the image is no longer available to copy.
- **Install APK** opens a screen for the selected device. Choose one local `.apk` file up to 128 MiB with **Choose APK**, then select **Install** to send it to Android. Check the device and Android user before installing. If Android reports that the same package is installed, choose **Replace installed app** to update it or **Cancel** to keep the existing version. Android Simulator keeps only one third-party app: installing another APK replaces the previous app without this confirmation, even if their application IDs differ. ADB Hub does not request downgrades or automatically grant permissions. Leaving the screen can stop an upload, but cannot undo an installation already sent to Android. If ADB Hub cannot confirm the result, check the device before trying again. Installing an APK does not change the selected app.

**Clear data**, **Uninstall**, and **Install APK** require `adb` on the OpenChamber host to report a transport ID for the selected device. If ADB Hub says the ID is unavailable, update Android SDK Platform Tools on that host. This check does not verify the device's physical identity or detect every ADB server restart performed outside ADB Hub.

### Project apps

To put commonly used apps first, commit a `.openchamber/adb-hub.json` file at the root of a project:

```json
{
  "apps": [
    { "label": "Example Debug", "applicationId": "com.example.debug" },
    { "label": "Example Release", "applicationId": "com.example.app" }
  ]
}
```

Use each app's exact Android application ID. Entries appear in file order under **Project apps**. A configured app that is not installed on the selected device cannot be selected. Other third-party installed apps remain searchable in the main panel; **Work Status** offers actions only for configured project apps.

In the main panel, use **Add to project** beside an installed app to choose a label and save it to the project checkout shown in the form. This requires OpenChamber popover support and the **Files** permission. It creates a missing configuration file, but does not overwrite invalid JSON or add a duplicate entry. Changes are local until committed. ADB Hub does not share your last selected app or device through this file. Use **Refresh** to pick up manual changes to the app list.

<a href="assets/work-status.png"><img src="assets/work-status.png" width="380" alt="ADB section in Work Status with quick actions for the selected project app"></a>

### Logcat

Open **Logcat** in the ADB Hub panel, choose **Device logs** or **Selected app** in the Logcat header, then select **Start**. **Start will capture** shows the source that will be used. **Selected app** is unavailable until an app is selected. **Device logs** reads the Logcat stream from the selected online device and does not require or change an app selection. An active capture stays pinned to its source and does not start or switch automatically. After a successful explicit switch from device A to device B, a capture on A is stopped without clearing its buffer or starting a capture on B; a capture on another device is not stopped. If the stop cannot be confirmed, the panel reports it and the new device remains selected. The retained buffer remains until a new capture starts or **Clear buffer** is used. To change the source otherwise, select **Stop**, choose the new source, and start again. **Work Status** actions use the current project target and require an app selected for the current device.

**Back to target**, closing the panel, or switching projects does not count as an explicit device change and does not stop a capture. Switching projects shows that project's selection; reopening Logcat shows the original capture source and recent entries. For **Selected app** captures on physical devices and ordinary Android emulators, restarting the app keeps the capture and updates its process filter when the new process appears. Disabling the extension or restarting its service ends the capture without automatically restarting it.

[Android Simulator](https://github.com/yschimke/android-simulator) sessions started with `--adb` on the OpenChamber host appear as **Android Simulator** in the device list. For these devices, **Device logs** is labeled **Simulator logs** and captures general logs from the current Simulator JVM without an app target; these are not Android system logs. Logcat needs Simulator 0.42.0 or later. If an APK install or another operation replaces the Simulator process, select **Stop**, then **Start** to capture from the new process.

Use **Filter logs** to filter the entries currently in the bounded in-memory buffer; changing the filter does not restart capture. `package:org.example.app` matches entries recorded with the exact package name `org.example.app`. Package matching relies on the metadata known when each entry is added to the buffer; entries are not relabeled later. Entries whose package is unknown remain in the full stream but do not match a package filter. `process:` matches process names. For **Simulator logs**, `package:` does not match entries because Simulator records do not provide package names. The **Selected app** capture filters by app process, not by Android user; it may include entries from the same package in both personal and work profiles. **Clear buffer** clears the in-memory buffer, not the device's Logcat buffer. Logs may contain sensitive information; take care before copying or sharing them. Choose a saved query from **Favorite filters** or use the star next to **Filter logs** to save the current query. Favorites stay in the local OpenChamber profile; favorites from the standalone Logcat are not imported.

<a href="assets/logcat.png"><img src="assets/logcat.png" width="680" alt="ADB Hub Logcat in Device logs mode with package:com.example.debug filter and mode selector in the header"></a>

## Development

Use Bun and run these commands from this extension directory:

```sh
bun install --frozen-lockfile
bun run check
bun test
bun run build
bun run guest-check
```

Tests use fake host and command inputs rather than real Android devices. OpenChamber loads the built files and does not compile TypeScript during installation. After changing source files, run the build and include the updated `ui/main.js` and `service/main.js` bundles with the package.

## License

ADB Hub is licensed under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the bundled OpenChamber SDK license.
