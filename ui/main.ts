import { connectHost } from '@openchamber/sdk';
import { applyHostReady, mountBanner, mountButton, mountSearchField } from '@openchamber/sdk/ui';
import { HubModel, canOpenDeepLinkOnDevice } from '../shared/model';
import type { HubState } from '../shared/model';
import type { Action, ActionConfirmation, DestructiveAction, AppDetails } from '../shared/protocol';
import { mountProjectPopover } from './project-popover';
import { LogcatView } from './logcat';
import { DeviceToolsView } from './device-tools';
import { createPermissionsView } from './permissions';
import { createStatusTarget, statusDetailsEligible } from './status-target';
import { mountBackButton } from './back-button';
import { createAdbConnection } from './adb-connection';

const host = connectHost();
const model = new HubModel(host);
const app = document.querySelector<HTMLElement>('#app')!;
let state: HubState | null = null;
let surface = 'panel';
let deviceQuery = '';
let packageQuery = '';
let localError = '';
let lastHeight = 0;
let directory: string | null | undefined;
let projectId: string | null = null;
let contextVersion = 0;
let confirmedProjectId: string | null = null;
let mode: 'target' | 'logcat' | 'permissions' | 'device-tools' | 'app-details' | 'deep-links' = 'target';
let logcat: LogcatView | null = null;
let deviceTools: DeviceToolsView | null = null;
let deviceStorage = false;
let confirmation: ActionConfirmation | null = null;
let preparing = false;
let confirmationVersion = 0;
let rawDirectory: string | null = null;
let popoversAvailable = false;
let started = false;
let childInitialized = false;
let deepLinkDraft = '';
let pickerOpen: boolean | null = null;
let pickerVersion = 0;
let lastSettledOnline: boolean | null = null;
let activePopover: { id: string; anchor: HTMLElement; applicationId: string; directory: string; version: number } | null = null;
let deferredRender = false;
let childDirectory: string | null = null;
let appDetails: AppDetails | null = null;
let appDetailsKey: string | null = null;
let appDetailsLoading = false;
let appDetailsRequest = 0;
let permissionNeedsReload = false;
function currentDetailsKey(current: HubState | null): string | null {
  if (!current?.project || !current.target) return null;
  return JSON.stringify([contextVersion, current.project.id, current.target.serial, current.target.packageName, targetIsSimulator(current)]);
}

function targetIsSimulator(current: HubState | null): boolean {
  return !!current?.target && current.devices.some((device) => device.serial === current.target?.serial && device.simulator === true);
}

function clearAppDetails(keepPage = false): void {
  appDetailsRequest++;
  appDetails = null; appDetailsKey = null; appDetailsLoading = false;
  if (!keepPage && mode === 'app-details') mode = 'target';
}

function loadAppDetails(force = false): void {
  const key = currentDetailsKey(state);
  const eligibleSurface = surface === 'status' ? statusDetailsEligible(state) : surface === 'panel' && (mode === 'target' || mode === 'app-details');
  if (!eligibleSurface || !key || !allowed(state) || targetIsSimulator(state) || appDetailsLoading || (!force && appDetailsKey === key)) return;
  const request = ++appDetailsRequest;
  appDetailsKey = key; appDetailsLoading = true; appDetails = null;
  render();
  void model.readAppDetails().then((value) => {
    if (request === appDetailsRequest && currentDetailsKey(state) === key) appDetails = value;
  }).catch(() => {}).finally(() => {
    if (request !== appDetailsRequest || currentDetailsKey(state) !== key) return;
    appDetailsLoading = false;
    render();
  });
}

const adbConnection = createAdbConnection({
  host, model, app, getState: () => state, getContext: () => contextVersion,
  getSurface: () => surface, getMode: () => mode,
  isActionConfirmationBlocked: () => preparing || !!confirmation,
  render, invoke, element, button,
});

const permissions = createPermissionsView({
  model, app, getState: () => state, getContext: () => contextVersion,
  isActive: () => mode === 'permissions', allowed, render,
  onBack: closePermissions, invoke, element, button,
});

function closePermissions(): void {
  permissions.close();
  permissionNeedsReload = false;
  if (mode === 'permissions') mode = 'target';
}

function openPermissions(): void {
  if (!allowed(state) || !state?.project || !state.target) return;
  resetConfirmation();
  permissions.open({ projectId: state.project.id, serial: state.target.serial, packageName: state.target.packageName, context: contextVersion });
  mode = 'permissions';
  permissions.load();
  app.querySelector<HTMLElement>('[data-focus-key="button:Back to target"] button')?.focus({ preventScroll: true });
}

function closeDeviceTools(): void {
  deviceTools?.dispose(); deviceTools = null;
  if (mode === 'device-tools') mode = 'target';
}

function openDeviceTools(tool: 'screenshot' | 'install'): void {
  const current = state;
  const serial = current?.selectedSerial;
  if (!current?.project || current.projectLoading || !serial || current.loadingDevices || current.saving || current.adbRecovery || !current.devices.some((item) => item.serial === serial && item.state === 'device')) return;
  resetConfirmation();
  const version = contextVersion;
  const project = current.project.id;
  const device = current.devices.find((item) => item.serial === serial);
  mode = 'device-tools';
  deviceTools = new DeviceToolsView(host, serial, device?.label || serial, () => mode === 'device-tools' && contextVersion === version && state?.project?.id === project && state.selectedSerial === serial && !!state.devices.find((item) => item.serial === serial && item.state === 'device'), () => state?.devices.some((item) => item.serial === serial && item.simulator === true) === true, () => {
    closeDeviceTools(); render(); app.querySelector<HTMLElement>(`[data-focus-key="button:${tool === 'screenshot' ? 'Screenshot' : 'Install APK'}"] button`)?.focus({ preventScroll: true });
  }, tool);
  render();
  app.querySelector<HTMLElement>('[data-tool-focus="Back to target"]')?.focus({ preventScroll: true });
  if (tool === 'screenshot') deviceTools.startCapture();
}

function retirePopover(): void {
  const active = activePopover;
  if (!active) return;
  activePopover = null;
  void host.closePopover(active.id).catch(() => {}).finally(() => reconcilePopover(active));
  if (deferredRender) { deferredRender = false; render(); }
}

function reconcilePopover(active: NonNullable<typeof activePopover>): void {
  if (surface === 'panel' && rawDirectory === active.directory && contextVersion === active.version && state?.project && !state.projectLoading) {
    void model.reloadProjectApps().catch(() => {});
  }
}

function resetConfirmation(): void {
  confirmationVersion++;
  confirmation = null;
  preparing = false;
}

function allowed(current: HubState | null): boolean {
  return !!current?.project && !!current.target && current.targetAvailable && !current.projectLoading && !current.loadingDevices && !current.loadingPackages && !current.saving && !current.running && (surface === 'status' || !current.adbRecovery);
}

function matchesConfirmation(value: ActionConfirmation, current: HubState | null): boolean {
  return !!current && current.project?.id === value.projectId && current.target?.serial === value.target.serial && current.target.packageName === value.target.packageName;
}

function focusCancel(): void {
  app.querySelector<HTMLElement>('[data-focus-key="button:Cancel"] button')?.focus({ preventScroll: true });
}

function prepare(action: DestructiveAction): void {
  if (preparing || !allowed(state)) return;
  adbConnection.resetRestart();
  const version = ++confirmationVersion;
  preparing = true;
  render();
  void model.prepareDestructiveAction(action).then((value) => {
    if (version !== confirmationVersion) return;
    preparing = false;
    if (value && value.action === action && matchesConfirmation(value, state) && allowed(state) && surface !== 'status' && mode === 'target') {
      confirmation = value;
      render();
      focusCancel();
    } else render();
  }).catch(() => {
    if (version !== confirmationVersion) return;
    preparing = false;
    localError = 'Could not prepare this action. Try again.';
    render();
  });
}

function leaveLogcat(): void {
  logcat?.dispose();
  logcat = null;
  mode = 'target';
  render();
  app.querySelector<HTMLElement>('[data-focus-key="button:Logcat"] button')?.focus({ preventScroll: true });
}

function clearSearch(): void {
  deviceQuery = '';
  packageQuery = '';
}

function setDirectory(value: string | null): void {
  if (rawDirectory !== value) deepLinkDraft = '';
  rawDirectory = value;
  const next = value ? value.replace(/\\/g, '/').replace(/\/+$/, '') || '/' : null;
  if (directory !== undefined && directory !== next) {
    pickerOpen = null; pickerVersion++; lastSettledOnline = null;
    adbConnection.closeWifi();
    clearAppDetails();
    closePermissions();
    closeDeviceTools();
    resetConfirmation();
    adbConnection.resetRestart();
    clearSearch();
    projectId = null;
    contextVersion++;
  }
  directory = next;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(parent: HTMLElement, label: string, onClick: () => void, disabled = false, loading = false, variant: 'default' | 'outline' | 'destructive' = 'outline'): void {
  const root = element('div');
  root.dataset.focusKey = `button:${label}`;
  parent.append(root);
  mountButton(root, { label, onClick, disabled, loading, size: 'sm', variant });
}

function navigationRow(parent: HTMLElement, label: string, hint: string, onClick: () => void, disabled = false): void {
  const root = element('div', 'navigation-root');
  root.dataset.focusKey = `button:${label}`;
  const control = element('button', 'navigation-row');
  control.type = 'button'; control.disabled = disabled;
  const copy = element('span', 'navigation-copy');
  copy.append(element('span', 'navigation-title', label));
  if (hint) copy.append(element('span', 'navigation-hint', hint));
  const arrow = element('span', 'navigation-arrow', '→');
  arrow.setAttribute('aria-hidden', 'true');
  control.append(copy, arrow);
  control.addEventListener('click', onClick);
  root.append(control); parent.append(root);
}

function invoke(action: () => Promise<void>): void {
  localError = '';
  void action().catch(() => {
    localError = 'Something went wrong. Try again.';
    render();
  });
}

function search(parent: HTMLElement, kind: 'device' | 'package'): void {
  const root = element('div', 'search');
  root.dataset.search = kind;
  parent.append(root);
  mountSearchField(root, {
    value: kind === 'device' ? deviceQuery : packageQuery,
    label: kind === 'device' ? 'Search devices' : 'Search apps',
    placeholder: kind === 'device' ? 'Search devices' : 'Search apps',
    onChange: (value) => {
      if (kind === 'device') deviceQuery = value;
      else packageQuery = value;
      render();
    },
  });
}

function option(parent: HTMLElement, title: string, detail: string, selected: boolean, disabled: boolean, onClick: () => void): void {
  const item = element('button', 'option');
  item.dataset.focusKey = `option:${title}:${detail}`;
  item.type = 'button';
  item.disabled = disabled;
  item.setAttribute('aria-pressed', String(selected));
  const content = element('span', 'option-content');
  content.append(element('span', 'option-title', title));
  if (detail) content.append(element('span', 'option-detail', detail));
  item.append(content);
  item.addEventListener('click', onClick);
  parent.append(item);
}

function openAddPopover(anchor: HTMLElement, applicationId: string): void {
  if (!popoversAvailable || !rawDirectory || surface !== 'panel' || !anchor.isConnected) return;
  const rect = anchor.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const id = `add-app-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
  activePopover = { id, anchor, applicationId, directory: rawDirectory, version: contextVersion };
  void host.openPopover({ id, anchor: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, width: 340, height: 320, side: 'bottom', focus: true, data: { kind: 'add-project-app', directory: rawDirectory, applicationId } }).catch(() => {
    if (activePopover?.id === id) activePopover = null;
    localError = 'Could not open Add to project on this host.'; render();
  });
}

function empty(parent: HTMLElement, text: string): void {
  parent.append(element('p', 'empty', text));
}

function picker(parent: HTMLElement, current: HubState): void {
  const wrapper = element('section', 'picker');
  wrapper.setAttribute('aria-label', 'Choose target');
  const recoveryBusy = !!current.adbRecovery;
  const isPickerOpen = adbConnection.hasActiveFlow() || (pickerOpen ?? (!current.projectLoading && !current.loadingDevices && (!current.target || !current.devices.some((device) => device.state === 'device'))));
  const heading = element('div', 'target-picker-heading');
  const savedDevice = current.devices.find((device) => device.serial === current.target?.serial);
  const savedName = current.target ? deviceIdentity(savedDevice?.label, current.target.serial) : '';
  const projectApp = current.projectApps.find((item) => item.applicationId === current.target?.packageName);
  const toggle = element('button', 'picker-toggle');
  toggle.type = 'button';
  toggle.dataset.focusKey = 'change-target';
  toggle.setAttribute('aria-expanded', String(isPickerOpen));
  toggle.setAttribute('aria-controls', 'target-picker-content');
  const selectedDevice = current.devices.find((device) => device.serial === current.selectedSerial);
  const title = current.target ? `${projectApp?.label || current.target.packageName} · ${savedName}` : current.projectLoading ? 'Loading project…' : current.selectedSerial ? `${deviceIdentity(selectedDevice?.label, current.selectedSerial)} · Choose an app` : 'Choose a device and an app';
  toggle.append(element('span', 'picker-toggle-label', title), element('span', 'picker-chevron', isPickerOpen ? '▴' : '▾'));
  toggle.addEventListener('click', () => {
    if (isPickerOpen && adbConnection.hasActiveFlow()) return;
    pickerOpen = !isPickerOpen; pickerVersion++; render();
  });
  const refresh = element('div', 'picker-refresh');
  adbConnection.mountRefresh(refresh, current);
  heading.append(toggle, refresh);
  wrapper.append(heading);
  if (current.target) {
    const checking = current.loadingDevices || current.loadingPackages;
    const version = appDetails && appDetailsKey === currentDetailsKey(current) ? ` · Version ${appDetails.versionName ?? 'unknown'} · code ${appDetails.versionCode ?? 'unknown'}` : '';
    wrapper.append(element('p', 'picker-summary', `${current.target.packageName} · ${checking ? 'Checking…' : current.targetAvailable ? 'Available' : 'Unavailable'}${version}`));
  }
  if (current.target && current.selectedSerial && current.target.serial !== current.selectedSerial) {
    wrapper.append(element('p', 'picker-warning', 'Selected device changed; the app target has not changed. Choose an app to change it.'));
  }
  if (current.target && !current.targetAvailable && !current.loadingDevices && !current.loadingPackages) {
    wrapper.append(element('p', 'picker-warning', 'Target unavailable. Reconnect the device and refresh, or choose another target.'));
  }
  const content = element('div', 'picker-content');
  content.id = 'target-picker-content';
  if (!isPickerOpen) { content.hidden = true; wrapper.append(content); parent.append(wrapper); return; }
  content.append(element('p', 'picker-hint', 'Choose a device, then an installed app.'));
  const grid = element('div', 'picker-grid');
  const devices = element('section', 'picker-column');
  devices.append(element('span', 'section-label', 'Device'));
  if (current.devices.some((device) => device.state === 'unauthorized')) {
    devices.append(element('p', 'device-recovery-hint device-authorization-hint', 'Confirm the USB debugging prompt on your device.'));
  }
  search(devices, 'device');
  const deviceList = element('div', 'options');
  const query = deviceQuery.trim().toLocaleLowerCase();
  const filteredDevices = current.devices.filter((device) => `${device.label} ${device.serial} ${device.state}`.toLocaleLowerCase().includes(query));
  if (current.projectLoading) empty(deviceList, 'Loading project…');
  else if (!current.project) empty(deviceList, 'Open a project to choose a target.');
  else if (current.loadingDevices) empty(deviceList, 'Loading devices…');
  else if (!current.devices.length) empty(deviceList, 'No devices found. Connect a device and refresh.');
  else if (!filteredDevices.length) empty(deviceList, 'No devices match your search.');
  else for (const device of filteredDevices) {
    const ready = device.state === 'device';
    const detail = `${device.serial}${ready ? '' : ` · ${device.state}`}`;
    option(deviceList, device.label || device.serial, detail, current.selectedSerial === device.serial, !ready || current.saving || !!current.running || recoveryBusy || adbConnection.blocksOtherActions(), () => {
      if (state?.selectedSerial === device.serial) return;
      packageQuery = '';
      pickerOpen = true; pickerVersion++;
      invoke(() => model.selectDevice(device.serial));
    });
  }
  devices.append(deviceList);
  const connection = element('div', 'connection-body');
  adbConnection.mountDeviceControls(connection, current);
  adbConnection.mountRestart(connection, current);
  adbConnection.mountConfirmation(connection, current);
  devices.append(connection);
  const packages = element('section', 'picker-column');
  packages.append(element('span', 'section-label', 'Installed app'));
  search(packages, 'package');
  const packageList = element('div', 'options');
  const packageFilter = packageQuery.trim().toLocaleLowerCase();
  const deviceReady = !!current.selectedSerial && selectedDevice?.state === 'device';
  const inventoryReady = deviceReady && current.packageInventoryReady && !current.loadingDevices && !current.loadingPackages;
  const installed = new Set(current.packages);
  const projectIds = new Set<string>();
  const projectApps = current.projectApps.filter((app) => {
    if (projectIds.has(app.applicationId)) return false;
    projectIds.add(app.applicationId);
    return true;
  });
  const matchesProject = projectApps.filter((app) => `${app.label} ${app.applicationId}`.toLocaleLowerCase().includes(packageFilter));
  const filteredPackages = [...installed].filter((name) => !projectIds.has(name) && name.toLocaleLowerCase().includes(packageFilter));
  if (current.projectAppsError) packages.append(element('p', 'project-apps-error', current.projectAppsError));
  const selectPackage = (name: string) => {
    const serial = current.selectedSerial;
    const project = current.project?.id;
    const version = contextVersion;
    const selectionVersion = pickerVersion;
    if (!serial || !project) return;
    invoke(async () => {
      await model.selectPackage(name);
      if (version !== contextVersion || selectionVersion !== pickerVersion || surface !== 'panel' || mode !== 'target' || state?.project?.id !== project || state.selectedSerial !== serial || state.target?.serial !== serial || state.target.packageName !== name) return;
      const focused = document.activeElement;
      const restoreFocus = focused === document.body || focused === null || !!(focused instanceof Element && focused.closest('.picker'));
      pickerOpen = adbConnection.hasActiveFlow(); pickerVersion++;
      render();
      if (restoreFocus) app.querySelector<HTMLElement>('[data-focus-key="change-target"]')?.focus({ preventScroll: true });
    });
  };
  if (matchesProject.length) {
    packageList.append(element('div', 'options-heading', 'Project apps'));
    for (const app of matchesProject) {
      const available = inventoryReady && installed.has(app.applicationId);
      const status = available ? '' : inventoryReady ? 'Not installed' : !current.selectedSerial ? 'Choose a device' : current.loadingDevices || current.loadingPackages ? 'Checking…' : 'Availability unknown';
      const detail = `${app.applicationId}${status ? ` · ${status}` : ''}`;
      const selected = current.target?.serial === current.selectedSerial && current.target.packageName === app.applicationId;
      option(packageList, app.label, detail, selected, !available || current.saving || !!current.running || recoveryBusy || adbConnection.blocksOtherActions(), () => selectPackage(app.applicationId));
    }
  }
  if (inventoryReady && filteredPackages.length) {
    if (projectApps.length) packageList.append(element('div', 'options-heading', 'Other installed apps'));
    for (const name of filteredPackages) {
      const selected = current.target?.serial === current.selectedSerial && current.target.packageName === name;
      const row = element('div', 'installed-row');
      option(row, name, '', selected, current.saving || !!current.running || recoveryBusy || adbConnection.blocksOtherActions(), () => selectPackage(name));
      const add = element('button', 'add-project', 'Add');
      add.type = 'button'; add.setAttribute('aria-label', `Add ${name} to project`);
      add.title = popoversAvailable ? 'Add to project' : 'Add to project is unavailable on this host';
      add.dataset.addApp = name;
      add.dataset.focusKey = `add:${name}`;
      add.disabled = !popoversAvailable || !rawDirectory || !current.project || current.projectLoading || recoveryBusy || adbConnection.blocksOtherActions();
      add.addEventListener('click', () => openAddPopover(add, name));
      row.append(add); packageList.append(row);
    }
  } else if (!matchesProject.length) {
    if (!current.project) empty(packageList, 'Open a project to choose an app.');
    else if (!current.selectedSerial) empty(packageList, 'Choose a device first.');
    else if (current.loadingDevices || current.loadingPackages) empty(packageList, 'Loading installed apps…');
    else if (!deviceReady) empty(packageList, 'This device is unavailable. Choose another device or refresh.');
    else if (!inventoryReady) empty(packageList, 'Installed apps are unavailable. Refresh to try again.');
    else if (!current.packages.length && !projectApps.length) empty(packageList, 'No installed apps found on this device.');
    else empty(packageList, 'No apps match your search.');
  }
  packages.append(packageList);
  if (current.target && current.target.serial === current.selectedSerial) {
    const clearSelection = element('div', 'clear-app-selection');
    button(clearSelection, 'Clear app selection', () => {
      pickerOpen = true;
      app.querySelector<HTMLInputElement>('[data-search="package"] input')?.focus({ preventScroll: true });
      invoke(() => model.clearAppSelection());
    }, !current.project || current.projectLoading || current.saving || !!current.running || recoveryBusy || adbConnection.blocksOtherActions() || preparing || !!confirmation);
    packages.append(clearSelection);
  }
  grid.append(devices, packages);
  content.append(grid);
  wrapper.append(content);
  parent.append(wrapper);
}

function deviceIdentity(label: string | undefined, serial: string): string {
  if (!label || label === serial) return serial;
  return label.endsWith(` (${serial})`) ? label : `${label} · ${serial}`;
}

const quickActions: { action: Action; label: string }[] = [{ action: 'launch', label: 'Launch' }, { action: 'stop', label: 'Force stop' }, { action: 'restart', label: 'Restart' }];

const statusTargetView = createStatusTarget({
  app, getState: () => state, isStatus: () => surface === 'status', allowed, render, element, button, quickActions,
  run: (action) => invoke(() => model.run(action)),
  select: (value, selector) => {
    const restoreFocus = selector.contains(document.activeElement);
    render();
    if (restoreFocus) app.querySelector<HTMLButtonElement>('[data-focus-key="project-app-select"]')?.focus({ preventScroll: true });
    localError = '';
    void model.selectPackage(value).catch(() => {
      localError = 'Something went wrong. Try again.';
      render();
    }).finally(() => {
      if (restoreFocus && surface === 'status' && document.activeElement === document.body) {
        app.querySelector<HTMLButtonElement>('[data-focus-key="project-app-select"]:not(:disabled)')?.focus({ preventScroll: true });
      }
    });
  },
});

function target(parent: HTMLElement, current: HubState): void {
  const card = element('section', 'target');
  card.append(element('div', 'section-label', 'Current app'));
  const targetDevice = current.devices.find((device) => device.serial === current.target?.serial);
  const checking = current.loadingDevices || current.loadingPackages;
  parent.append(card);
  if (!current.target) {
    if (current.saving) card.append(element('p', 'action-hint', 'Saving target…'));
    else card.append(element('p', 'action-hint', current.project ? 'Choose a device and an app to get started.' : 'Open a project to get started.'));
    return;
  }
  const actions = element('div', 'actions');
  if (current.selectedSerial && current.selectedSerial !== current.target.serial) {
    card.append(element('p', 'app-device-warning', `App on ${deviceIdentity(targetDevice?.label, current.target.serial)}`));
  }
  const blocked = !current.project || !current.target || !current.targetAvailable || current.projectLoading || checking || current.saving || !!current.running || !!current.adbRecovery || adbConnection.blocksOtherActions();
  for (const spec of quickActions) button(actions, spec.label, () => invoke(() => model.run(spec.action)), blocked, current.running === spec.action, spec.action === 'launch' ? 'default' : 'outline');
  card.append(actions);
  const appLinks = element('div', 'app-links');
  appDetailsEntry(appLinks, current);
  permissionsEntry(appLinks, current);
  card.append(appLinks);
  const data = element('div', 'app-data');
  const destructive = element('div', 'data-action-buttons');
  button(destructive, 'Clear data', () => prepare('clear-data'), blocked || preparing || !!confirmation);
  button(destructive, 'Uninstall', () => prepare('uninstall'), blocked || preparing || !!confirmation);
  data.append(destructive);
  if (preparing) data.append(element('p', 'confirmation-hint', 'Checking target…'));
  if (confirmation) {
    const value = confirmation;
    const box = element('section', 'confirmation');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', value.action === 'clear-data' ? 'Confirm clear data' : 'Confirm uninstall');
    const heading = element('h2', '', value.action === 'clear-data' ? 'Clear app data?' : 'Uninstall app?');
    const consequence = element('p', 'confirmation-hint', value.action === 'clear-data' ? 'This removes the app’s data for this Android user.' : 'This removes the app and its data for this Android user.');
    const device = current.devices.find((item) => item.serial === value.target.serial);
    const deviceName = device?.label && device.label !== value.target.serial ? `${device.label} · ${value.target.serial}` : value.target.serial;
    const identity = element('p', 'confirmation-identity', `${value.target.packageName}\n${deviceName}\nAndroid user ${value.userId}`);
    const buttons = element('div', 'confirmation-buttons');
    button(buttons, 'Cancel', () => { resetConfirmation(); render(); app.querySelector<HTMLElement>(`[data-focus-key="button:${value.action === 'clear-data' ? 'Clear data' : 'Uninstall'}"] button`)?.focus({ preventScroll: true }); });
    const confirmRoot = element('div');
    confirmRoot.dataset.focusKey = 'button:Confirm action';
    buttons.append(confirmRoot);
    mountButton(confirmRoot, { label: value.action === 'clear-data' ? 'Clear data' : 'Uninstall', size: 'sm', variant: 'destructive', disabled: blocked || !matchesConfirmation(value, current), onClick: () => {
      if (confirmation !== value || !matchesConfirmation(value, state) || !allowed(state) || mode !== 'target' || surface === 'status') return;
      resetConfirmation();
      render();
      invoke(() => model.run(value.action, value));
    } });
    box.append(heading, consequence, identity, buttons);
    data.append(box);
  }
  card.append(data);
  if (current.saving) card.append(element('p', 'action-hint', 'Saving target…'));
  else if (current.target && !current.targetAvailable && !checking) card.append(element('p', 'action-hint', 'Target unavailable. Reconnect the device and refresh, or choose another target.'));
}

function deepLinks(parent: HTMLElement, current: HubState): void {
  const section = element('section', 'deep-links');
  const form = element('form', 'deep-links-form');
  const fieldRoot = element('div', 'deep-links-field'); fieldRoot.dataset.search = 'deep-link';
  const field = element('input', 'deep-links-input');
  field.type = 'text'; field.placeholder = 'https://… or app://…'; field.autocomplete = 'off';
  field.setAttribute('aria-label', 'Deep link'); field.value = deepLinkDraft;
  fieldRoot.append(field);
  const submitRoot = element('div');
  const deviceRoot = element('div');
  const openLink = () => {
    if (!allowed(state) || !deepLinkDraft.trim()) return;
    invoke(() => model.openDeepLink(deepLinkDraft));
  };
  const submit = mountButton(submitRoot, { label: 'Open in app', size: 'sm', variant: 'outline', disabled: !allowed(current) || !deepLinkDraft.trim(), loading: current.running === 'deep-link', onClick: openLink });
  const openOnDevice = () => {
    if (!canOpenDeepLinkOnDevice(state) || !deepLinkDraft.trim()) return;
    invoke(() => model.openDeepLinkOnDevice(deepLinkDraft));
  };
  const deviceSubmit = mountButton(deviceRoot, { label: 'Let Android choose', size: 'sm', variant: 'outline', disabled: !canOpenDeepLinkOnDevice(current) || !deepLinkDraft.trim(), loading: current.running === 'deep-link-device', onClick: openOnDevice });
  field.addEventListener('input', () => {
    deepLinkDraft = field.value;
    submit.update({ disabled: !allowed(state) || !deepLinkDraft.trim() });
    deviceSubmit.update({ disabled: !canOpenDeepLinkOnDevice(state) || !deepLinkDraft.trim() });
  });
  field.addEventListener('keydown', (event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); openLink(); } });
  form.addEventListener('submit', (event) => event.preventDefault());
  const buttons = element('div', 'deep-link-actions');
  const mismatch = !!current.target && !!current.selectedSerial && current.target.serial !== current.selectedSerial;
  const appDevice = current.devices.find((item) => item.serial === current.target?.serial);
  const selectedDevice = current.devices.find((item) => item.serial === current.selectedSerial);
  const appGroup = element('div', 'deep-link-action');
  const deviceGroup = element('div', 'deep-link-action');
  const appDestination = element('span', mismatch ? 'destination mismatch' : 'destination', current.target ? `${current.target.packageName} on ${deviceIdentity(appDevice?.label, current.target.serial)}` : 'Choose an app target first');
  const deviceDestination = element('span', mismatch ? 'destination mismatch' : 'destination', current.selectedSerial ? `Selected device: ${deviceIdentity(selectedDevice?.label, current.selectedSerial)}` : 'Choose a device first');
  appDestination.id = 'deep-link-app-destination';
  deviceDestination.id = 'deep-link-device-destination';
  appGroup.append(submitRoot, appDestination);
  deviceGroup.append(deviceRoot, deviceDestination);
  buttons.append(appGroup, deviceGroup);
  form.append(fieldRoot);
  const shared = !mismatch && current.selectedSerial ? element('p', 'deep-link-shared', `Device: ${deviceIdentity(selectedDevice?.label, current.selectedSerial)}`) : null;
  if (shared) { shared.id = 'deep-link-shared-destination'; form.append(shared); }
  form.append(buttons); section.append(form); parent.append(section);
  submitRoot.querySelector('button')?.setAttribute('aria-describedby', `deep-link-app-destination${shared && current.target ? ' deep-link-shared-destination' : ''}`);
  deviceRoot.querySelector('button')?.setAttribute('aria-describedby', `deep-link-device-destination${shared ? ' deep-link-shared-destination' : ''}`);
}

function permissionsEntry(parent: HTMLElement, current: HubState): void {
  navigationRow(parent, 'Permissions', '', openPermissions, !allowed(current) || adbConnection.blocksOtherActions());
}

function appDetailsEntry(parent: HTMLElement, current: HubState): void {
  navigationRow(parent, 'App details', '', () => {
    if (!allowed(state)) return;
    resetConfirmation(); mode = 'app-details'; render();
    app.querySelector<HTMLElement>('[data-focus-key="button:Back to target"] button')?.focus({ preventScroll: true });
    loadAppDetails();
  }, !allowed(current) || adbConnection.blocksOtherActions());
}

function appDetailsPage(parent: HTMLElement, current: HubState): void {
  const page = element('section', 'app-details-page');
  const header = element('div', 'permissions-header');
  mountBackButton(header, () => { mode = 'target'; render(); app.querySelector<HTMLElement>('[data-focus-key="button:App details"] button')?.focus({ preventScroll: true }); });
  header.append(element('h1', '', 'App details')); page.append(header);
  const source = element('div', 'permissions-source');
  source.append(element('strong', '', current.target?.packageName ?? 'No target selected'));
  if (current.target) {
    const device = current.devices.find((item) => item.serial === current.target?.serial);
    source.append(element('div', 'permissions-subtitle', device?.label && device.label !== current.target.serial ? `${device.label} · ${current.target.serial}` : current.target.serial));
  }
  page.append(source);
  const simulator = targetIsSimulator(current);
  if (!simulator) {
    const controls = element('div', 'permissions-actions');
    button(controls, 'Refresh', () => loadAppDetails(true), appDetailsLoading || !allowed(current), appDetailsLoading);
    page.append(controls);
  }
  if (simulator) page.append(element('p', 'permissions-empty', 'App details are unavailable via ADB on Android Simulator.'));
  else if (appDetailsLoading) page.append(element('p', 'permissions-empty', 'Loading app details…'));
  else if (!appDetails) page.append(element('p', 'permissions-empty', 'App details are unavailable. Try Refresh.'));
  else {
    const info = element('div', 'app-details-info');
    const rows: [string, string][] = [
      ['Version', appDetails.versionName ?? 'Unavailable'], ['Version code', appDetails.versionCode ?? 'Unavailable'],
      ['Minimum SDK', appDetails.minSdk === null ? 'Unavailable' : String(appDetails.minSdk)],
      ['Target SDK', appDetails.targetSdk === null ? 'Unavailable' : String(appDetails.targetSdk)],
    ];
    for (const [label, value] of rows) {
      const row = element('div', 'app-details-info-row'); row.append(element('span', '', label), element('span', '', value)); info.append(row);
    }
    page.append(info);
    if (!appDetails.components) page.append(element('p', 'permissions-empty', 'Component information is unavailable on this device.'));
    else for (const [label, items] of Object.entries(appDetails.components)) {
      const group = element('section', 'app-details-group');
      const title = label.charAt(0).toUpperCase() + label.slice(1);
      group.append(element('h2', '', title));
      if (!items.length) group.append(element('p', 'app-details-empty', 'None reported.'));
      else {
        const list = element('ul', 'app-details-list');
        for (const item of items) list.append(element('li', '', item));
        group.append(list);
      }
      page.append(group);
    }
  }
  parent.append(page);
}

function deviceToolsEntry(parent: HTMLElement, current: HubState): void {
  const device = current.devices.find((item) => item.serial === current.selectedSerial);
  const enabled = !!current.project && !current.projectLoading && !current.loadingDevices && !current.saving && !current.adbRecovery && !adbConnection.blocksOtherActions() && device?.state === 'device';
  const section = element('section', 'device-tools-entry');
  section.append(element('h2', '', 'Device tools'));
  if (!current.loadingDevices && device?.state !== 'device') {
    section.append(element('p', 'navigation-hint', 'Choose an available device'));
  }
  const actions = element('div', 'device-tool-actions');
  button(actions, 'Screenshot', () => openDeviceTools('screenshot'), !enabled);
  button(actions, 'Install APK', () => openDeviceTools('install'), !enabled);
  section.append(actions);
  parent.append(section);
}

function logcatEntry(parent: HTMLElement, current: HubState): void {
  const section = element('section', 'logcat-entry');
  navigationRow(section, 'Logcat', 'View device logs', () => { resetConfirmation(); mode = 'logcat'; render(); }, !!current.adbRecovery || adbConnection.blocksOtherActions());
  navigationRow(section, 'Deep Links', '', () => {
    resetConfirmation(); mode = 'deep-links'; render();
    app.querySelector<HTMLElement>('[data-focus-key="button:Back to target"] button')?.focus({ preventScroll: true });
  }, !!current.adbRecovery || adbConnection.blocksOtherActions());
  parent.append(section);
}

function statusTarget(parent: HTMLElement, current: HubState): void {
  statusTargetView.mount(parent, current, appDetailsKey === currentDetailsKey(current) ? appDetails : null);
}

function render(): void {
  if (!state) return;
  adbConnection.closeWifiIfInactive();
  if (activePopover && !activePopover.anchor.isConnected) retirePopover();
  if (surface !== 'status' && mode === 'logcat') {
    if (!logcat) {
      logcat = new LogcatView(host, state, leaveLogcat, deviceStorage);
      logcat.mount(app);
    } else logcat.updateTarget(state);
    return;
  }
  if (surface !== 'status' && mode === 'device-tools' && deviceTools) {
    deviceTools.mount(app);
    return;
  }
  const focused = document.activeElement instanceof HTMLElement && app.contains(document.activeElement) ? document.activeElement : null;
  const active = focused instanceof HTMLInputElement ? focused : null;
  const searchKind = active?.closest<HTMLElement>('[data-search]')?.dataset.search;
  const wifiField = active?.dataset.wifiField;
  const focusKey = focused?.closest<HTMLElement>('[data-focus-key]')?.dataset.focusKey;
  const selectionStart = active?.selectionStart ?? null;
  const selectionEnd = active?.selectionEnd ?? null;
  const current = state;
  const compact = surface === 'status';
  const page = element('div', compact ? 'status' : 'panel');
  if (!compact && (mode === 'permissions' || mode === 'app-details' || mode === 'deep-links')) {
    if (mode === 'permissions') permissions.mount(page, current);
    else if (mode === 'app-details') appDetailsPage(page, current);
    else {
      const header = element('div', 'permissions-header');
      mountBackButton(header, () => { mode = 'target'; render(); app.querySelector<HTMLElement>('[data-focus-key="button:Deep Links"] button')?.focus({ preventScroll: true }); });
      header.append(element('h1', '', 'Deep Links'));
      page.append(header);
      const notice = localError ? { tone: 'error' as const, text: localError } : current.notice;
      if (notice) {
        const root = element('div', 'notice');
        root.setAttribute('role', notice.tone === 'error' ? 'alert' : 'status');
        page.append(root);
        mountBanner(root, { tone: notice.tone, title: notice.text });
      }
      deepLinks(page, current);
    }
    app.replaceChildren(page);
    if (mode === 'deep-links' && searchKind === 'deep-link') {
      const next = app.querySelector<HTMLInputElement>('[data-search="deep-link"] input');
      next?.focus({ preventScroll: true });
      if (next && selectionStart !== null && selectionEnd !== null) next.setSelectionRange(selectionStart, selectionEnd);
    }
    if (focusKey) {
      const wrapper = Array.from(app.querySelectorAll<HTMLElement>('[data-focus-key]')).find((node) => node.dataset.focusKey === focusKey);
      const next = wrapper?.querySelector<HTMLButtonElement>('button');
      if (next && !next.disabled) next.focus({ preventScroll: true });
    }
    return;
  }
  let notice = localError ? { tone: 'error' as const, text: localError } : current.notice;
  if (compact && !current.project) {
    statusTargetView.resetSelector();
    if (!current.projectLoading && current.notice?.tone === 'error') {
      notice = { tone: 'error', text: 'Could not identify the project for this chat. Open a project to use ADB actions.' };
    } else {
      notice = null;
      const hint = element('p', 'status-help', current.projectLoading ? 'Finding the project…' : 'Open a project to use ADB actions.');
      hint.setAttribute('role', 'status');
      page.append(hint);
    }
  } else if (compact) statusTarget(page, current);
  if (notice) {
    const root = element('div', 'notice');
    root.setAttribute('role', notice.tone === 'error' ? 'alert' : 'status');
    page.append(root);
    mountBanner(root, { tone: notice.tone, title: notice.text });
  }
  if (!compact) {
    const layout = element('div', 'panel-layout');
    picker(layout, current);
    const side = element('div', 'panel-side');
    logcatEntry(side, current); deviceToolsEntry(side, current);
    layout.append(side);
    target(layout, current);
    page.append(layout);
  }
  if (activePopover) retirePopover();
  app.replaceChildren(page);
  if (wifiField) {
    const next = app.querySelector<HTMLInputElement>(`[data-wifi-field="${wifiField}"]`);
    if (next && !next.disabled) {
      next.focus({ preventScroll: true });
      if (selectionStart !== null && selectionEnd !== null) next.setSelectionRange(selectionStart, selectionEnd);
    }
  } else if (searchKind) {
    const next = app.querySelector<HTMLInputElement>(`[data-search="${searchKind}"] input`);
    if (next) {
      next.focus({ preventScroll: true });
      if (selectionStart !== null && selectionEnd !== null) next.setSelectionRange(selectionStart, selectionEnd);
    }
  } else if (focusKey) {
    const wrapper = Array.from(app.querySelectorAll<HTMLElement>('[data-focus-key]')).find((node) => node.dataset.focusKey === focusKey);
    const next = wrapper?.matches('button, summary, select') ? wrapper : wrapper?.querySelector<HTMLElement>('button');
    if (next && !((next instanceof HTMLButtonElement || next instanceof HTMLSelectElement) && next.disabled)) next.focus({ preventScroll: true });
    else if (!next && focusKey.startsWith('add:')) app.querySelector<HTMLInputElement>('[data-search="package"] input')?.focus({ preventScroll: true });
  }
  const highlightedId = compact ? statusTargetView.highlightedId() : null;
  if (highlightedId) app.querySelector<HTMLElement>(`#${highlightedId}`)?.scrollIntoView({ block: 'nearest' });
  measure();
  if (!activePopover) loadAppDetails();
}

function measure(): void {
  if (surface !== 'status') return;
  requestAnimationFrame(() => {
    const height = Math.max(24, Math.min(480, Math.ceil(app.scrollHeight)));
    if (height !== lastHeight) {
      lastHeight = height;
      void host.setHeight(height).catch(() => {});
    }
  });
}

app.addEventListener('keydown', (event) => {
  if (adbConnection.cancelOnEscape(event)) return;
  if (permissions.cancelConfirmation(event)) return;
  if (event.key === 'Escape' && confirmation && surface !== 'status' && mode === 'target') {
    const key = confirmation.action === 'clear-data' ? 'Clear data' : 'Uninstall';
    event.preventDefault(); event.stopPropagation(); resetConfirmation(); render();
    app.querySelector<HTMLElement>(`[data-focus-key="button:${key}"] button`)?.focus({ preventScroll: true });
  }
});
document.addEventListener('click', statusTargetView.outsideClick);

host.onReady((ready) => {
  applyHostReady(ready, document.documentElement);
  const previousSurface = surface;
  surface = ready.surface;
  if (surface === 'popover') {
    adbConnection.closeWifiIfOpen();
    if (!childInitialized) { childInitialized = true; childDirectory = ready.directory; mountProjectPopover(host, app, ready); }
    else if (ready.directory !== childDirectory) void host.close().catch(() => {});
    return;
  }
  setDirectory(ready.directory);
  popoversAvailable = ready.features?.popovers === true;
  if (surface === 'status') { resetConfirmation(); adbConnection.resetRestart(); closePermissions(); closeDeviceTools(); if (previousSurface !== 'status') clearAppDetails(); }
  deviceStorage = ready.features?.deviceStorage === true;
  if (surface === 'status' && logcat) { logcat.dispose(); logcat = null; mode = 'target'; }
  else logcat?.reconnect();
  lastHeight = 0;
  if (!started) {
    started = true;
    model.subscribe((next) => {
      if (state && state.project?.id !== next.project?.id) adbConnection.closeWifiIfOpen();
      if (mode === 'permissions' && !permissions.matches(next)) closePermissions();
      if (state && (state.project?.id !== next.project?.id || state.target?.serial !== next.target?.serial || state.target?.packageName !== next.target?.packageName)) deepLinkDraft = '';
      if (confirmation && !matchesConfirmation(confirmation, next)) resetConfirmation();
      if (preparing && state && (state.project?.id !== next.project?.id || state.target?.serial !== next.target?.serial || state.target?.packageName !== next.target?.packageName)) resetConfirmation();
      if (next.project && next.project.id !== confirmedProjectId) {
        if (confirmedProjectId !== null && mode === 'logcat') { logcat?.dispose(); logcat = null; mode = 'target'; }
        confirmedProjectId = next.project.id;
      }
      if (next.project && projectId !== next.project.id) {
        if (projectId !== null) { adbConnection.closeWifi(); clearSearch(); contextVersion++; pickerOpen = null; pickerVersion++; }
        lastSettledOnline = null;
        projectId = next.project.id;
      }
      if (next.project && !next.projectLoading && !next.loadingDevices) {
        const online = next.devices.some((device) => device.state === 'device');
        if (online) lastSettledOnline = true;
        else if (state?.loadingDevices && !next.adbRecovery && next.notice?.tone !== 'error') {
          if (lastSettledOnline === true) { pickerOpen = null; pickerVersion++; }
          lastSettledOnline = false;
        }
      }
      const sameContext = state?.project?.id === next.project?.id && state?.target?.serial === next.target?.serial && state?.target?.packageName === next.target?.packageName;
      const typeChanged = !!state && sameContext && targetIsSimulator(state) !== targetIsSimulator(next);
      const toolsTypeChanged = !!state && state.selectedSerial === next.selectedSerial && state.devices.some((device) => device.serial === state?.selectedSerial && device.simulator === true) !== next.devices.some((device) => device.serial === next.selectedSerial && device.simulator === true);
      if (typeChanged) { permissions.invalidate(); permissionNeedsReload = mode === 'permissions'; }
      if (!sameContext || !next.targetAvailable) clearAppDetails();
      else if (typeChanged) clearAppDetails(true);
      state = next;
      if (mode === 'device-tools' && !deviceTools?.isCurrent()) closeDeviceTools();
      else if (mode === 'device-tools' && toolsTypeChanged) deviceTools?.refresh();
      if (activePopover && sameContext) deferredRender = true;
      else render();
      if (permissionNeedsReload && mode === 'permissions' && allowed(state)) { permissionNeedsReload = false; permissions.load(); }
    });
    model.start();
  } else render();
});
host.onDirectory((next) => { if (surface !== 'popover') setDirectory(next); });
host.onPopoverClosed((event) => {
  const active = activePopover;
  if (!active || active.id !== event.id) return;
  activePopover = null;
  reconcilePopover(active);
  if (deferredRender) { deferredRender = false; render(); }
  if (event.reason === 'closed' || event.reason === 'escape') {
    const anchor = active.anchor.isConnected ? active.anchor : Array.from(app.querySelectorAll<HTMLElement>('[data-add-app]')).find((node) => node.dataset.addApp === active.applicationId);
    anchor?.focus({ preventScroll: true });
  }
});
app.addEventListener('scroll', retirePopover, true);
window.addEventListener('resize', retirePopover);
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(measure).observe(app);
