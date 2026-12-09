export interface BrowserProfile {
  id: string;
  name: string;
  createdAt: number;
  sharedWith?: string;
  /** Anti-detection script on this profile's pages. Absent = on (behaviour before the setting existed). */
  stealth?: boolean;
  /** Keep session cookies (30 days) across restarts. Absent = on for older profiles; new profiles start off. */
  persistSessionCookies?: boolean;
  /** Read-only mode: blocks AI tasks from clicking, typing, drawing, or modifying data in this profile. */
  readOnly?: boolean;
}
export interface SocialAccountInfo {
  platform: string;
  name: string;
  loggedIn: boolean;
  username?: string;
}

export interface ProfileSummary extends BrowserProfile {
  lockOwner: string | null;
  sessionProfileId: string;
  sharedProfiles: string[];
  loggedInServices?: string[];
  socialAccounts?: SocialAccountInfo[];
}
export interface ProfileState {
  profiles: ProfileSummary[];
  activeProfileId: string;
  persistent: true;
}

