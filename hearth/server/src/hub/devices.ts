import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { paths } from "../config";
import type { RoleId } from "../types";

/** Device roles that pair through /pair. "listen" and "pair" are laptop pages. */
export const DEVICE_ROLES: RoleId[] = ["tv", "gma-phone", "papa", "rohan", "ipad", "frame", "console"];
export const DEVICE_LABELS: Record<RoleId, string> = {
  tv: "TV · Martha's living room",
  "gma-phone": "Phone 1 · Martha",
  papa: "Phone 3 · Papa (David)",
  rohan: "Phone 4 · Rohan",
  ipad: "iPad · Family board",
  frame: "Photo frame · Martha",
  console: "Laptop · Judge console",
};

interface DevicesFile {
  tokens: Record<string, string>;
  createdAt: number;
}

function loadOrCreate(): DevicesFile {
  if (existsSync(paths.devices)) {
    try {
      const parsed = JSON.parse(readFileSync(paths.devices, "utf8")) as DevicesFile;
      if (parsed?.tokens && DEVICE_ROLES.every((r) => typeof parsed.tokens[r] === "string")) return parsed;
    } catch {
      // regenerate below
    }
  }
  const tokens: Record<string, string> = {};
  for (const r of DEVICE_ROLES) tokens[r] = randomBytes(16).toString("hex");
  const file: DevicesFile = { tokens, createdAt: Date.now() };
  mkdirSync(dirname(paths.devices), { recursive: true });
  writeFileSync(paths.devices, JSON.stringify(file, null, 2));
  return file;
}

export interface Presence {
  role: RoleId;
  online: boolean;
  sockets: number;
  lastSeen?: number;
}

export class DeviceRegistry {
  private file: DevicesFile;
  private presence = new Map<RoleId, { sockets: Set<string>; lastSeen?: number }>();

  constructor() {
    this.file = loadOrCreate();
    for (const r of DEVICE_ROLES) this.presence.set(r, { sockets: new Set() });
  }

  tokenFor(role: RoleId): string {
    return this.file.tokens[role];
  }

  roleForToken(token: string | undefined | null): RoleId | null {
    if (!token) return null;
    for (const r of DEVICE_ROLES) if (this.file.tokens[r] === token) return r;
    return null;
  }

  connect(role: RoleId, socketId: string) {
    const p = this.presence.get(role)!;
    p.sockets.add(socketId);
    p.lastSeen = Date.now();
  }

  disconnect(role: RoleId, socketId: string) {
    const p = this.presence.get(role);
    if (!p) return;
    p.sockets.delete(socketId);
    p.lastSeen = Date.now();
  }

  isOnline(role: RoleId): boolean {
    return (this.presence.get(role)?.sockets.size ?? 0) > 0;
  }

  list(): Presence[] {
    return DEVICE_ROLES.map((role) => {
      const p = this.presence.get(role)!;
      return { role, online: p.sockets.size > 0, sockets: p.sockets.size, lastSeen: p.lastSeen };
    });
  }
}

/** Process-wide device registry (tokens persisted in data/devices.json). */
export const devices = new DeviceRegistry();
