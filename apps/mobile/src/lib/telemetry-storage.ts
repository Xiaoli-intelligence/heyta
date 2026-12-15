import type { TelemetryStoragePort } from '@heyta/app-host';
import { deleteDevicePref, readDevicePref, writeDevicePref } from '../prefs/device-prefs';

export const telemetryStorage: TelemetryStoragePort = {
  getItem: key => readDevicePref(key) ?? null,
  setItem: (key, value) => { writeDevicePref(key, value); },
  removeItem: key => { deleteDevicePref(key); },
};
