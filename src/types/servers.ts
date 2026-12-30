import type { AddRule } from './addRule';
import type { SeedTimeRule } from './seedTimeLimit';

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
}

export interface SavedServer {
  id: string;
  name: string;
  /** As it was when another server took over; the one at work is in the settings */
  profile: ServerProfile;
}
