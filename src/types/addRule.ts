/** What a torrent from a site, or on a tracker, is added with */
export interface AddRule {
  /** The host: "example.org" also covers "tracker.example.org" */
  site: string;
  category: string;
  /** Separated by commas, as in the add window */
  labels: string;
  /** Empty: the server's default folder */
  folder: string;
  start: AddRuleStart;
}

/** Empty: as the server is set */
export type AddRuleStart = '' | 'start' | 'paused';
