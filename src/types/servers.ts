import type { AddRule } from './addRule';
import type { SeedTimeRule } from './seedTimeLimit';

/** A filter and an order kept under a name */
export interface SavedView {
  name: string;
  filters: readonly { label: string; custom: boolean }[];
  search: string;
  sort: { by: string; direction: number };
}

export interface ServerProfile {
  hostname: string;
  ssl: boolean;
  port: number;
  pathname: string;
  webPathname: string;
  authenticationRequired: boolean;
  login: string;
  password: string;
  folders: readonly { name: string; path: string }[];
  addRules: readonly AddRule[];
  seedTimeLimits: readonly SeedTimeRule[];
  /** Of this server: they name its categories, tags and trackers */
  views: readonly SavedView[];
}

export interface SavedServer {
  id: string;
  name: string;
  /** As it was when another server took over; the one at work is in the settings */
  profile: ServerProfile;
}
