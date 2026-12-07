// Web Bluetooth connection to a standard Heart Rate sensor (service 0x180D, Heart Rate Measurement
// characteristic 0x2A37). Garmin watches expose this when "Broadcast Heart Rate" is on. One shared
// connection for the page; every LiveHeartRateSlot shows the same reading.
import { parseHeartRateMeasurement } from "./hr.ts";

export type BleStatus = "idle" | "connecting" | "connected" | "error";
export interface BleState {
  status: BleStatus;
  deviceName: string | null;
  bpm: number | null;
  contact: boolean | null;
  /** Date.now() of the latest reading. */
  at: number | null;
  message: string | null;
}

let state: BleState = { status: "idle", deviceName: null, bpm: null, contact: null, at: null, message: null };
const listeners = new Set<() => void>();
let device: BluetoothDevice | null = null;
let characteristic: BluetoothRemoteGATTCharacteristic | null = null;

export const getBleState = () => state;
export function subscribeBle(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
function set(patch: Partial<BleState>) {
  state = { ...state, ...patch };
  for (const l of [...listeners]) l();
}

/** Why live heart rate can't work here, or null when Web Bluetooth is available. */
export function bluetoothUnsupportedReason(): string | null {
  if (typeof navigator === "undefined") return "Live heart rate needs a browser.";
  if (typeof window !== "undefined" && !window.isSecureContext) return "Live heart rate needs a secure (https) page.";
  if (!("bluetooth" in navigator) || !navigator.bluetooth) {
    return "Live heart rate isn't supported in this browser (e.g. iOS Safari or Firefox). Use Chrome or Edge on Android, macOS, Windows or ChromeOS.";
  }
  return null;
}

function onValue(e: Event) {
  const c = e.target as BluetoothRemoteGATTCharacteristic | null;
  const v = c?.value;
  if (!v) return;
  const m = parseHeartRateMeasurement(v);
  if (m && m.bpm > 0) set({ bpm: m.bpm, contact: m.contact, at: Date.now() });
}

function onDisconnected() {
  cleanup();
  set({ status: "idle", bpm: null, at: null, message: "Heart-rate sensor disconnected." });
}

function cleanup() {
  characteristic?.removeEventListener("characteristicvaluechanged", onValue);
  device?.removeEventListener("gattserverdisconnected", onDisconnected);
  characteristic = null;
}

/** Ask for a heart-rate sensor and start notifications. Must be called from a click handler. */
export async function connectHeartRate(): Promise<void> {
  const reason = bluetoothUnsupportedReason();
  if (reason) { set({ status: "error", message: reason }); return; }
  if (state.status === "connecting" || state.status === "connected") return;
  set({ status: "connecting", message: null });
  try {
    const d = await navigator.bluetooth.requestDevice({ filters: [{ services: ["heart_rate"] }] });
    device = d;
    d.addEventListener("gattserverdisconnected", onDisconnected);
    const server = await d.gatt?.connect();
    if (!server) throw new Error("This device has no GATT server.");
    const service = await server.getPrimaryService("heart_rate");
    const c = await service.getCharacteristic("heart_rate_measurement");
    characteristic = c;
    c.addEventListener("characteristicvaluechanged", onValue);
    await c.startNotifications();
    set({ status: "connected", deviceName: d.name ?? "Heart-rate sensor", message: null });
  } catch (e) {
    cleanup();
    try { device?.gatt?.disconnect(); } catch { /* already gone */ }
    device = null;
    const name = e instanceof Error ? e.name : "";
    // NotFoundError: the user closed the chooser.
    set({
      status: name === "NotFoundError" ? "idle" : "error",
      message: name === "NotFoundError" ? null : `Couldn't connect: ${e instanceof Error ? e.message : String(e)}`,
    });
  }
}

export function disconnectHeartRate(): void {
  const d = device;
  cleanup();
  device = null;
  try { d?.gatt?.disconnect(); } catch { /* ignore */ }
  set({ status: "idle", bpm: null, at: null, contact: null, message: null });
}

// Reference count of mounted views: the last one to unmount disconnects.
let views = 0;
export function retainHeartRateView(): () => void {
  views++;
  return () => {
    views--;
    if (views <= 0) { views = 0; if (device) disconnectHeartRate(); }
  };
}
