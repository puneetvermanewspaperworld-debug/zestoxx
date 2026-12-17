import pkg from "../package.json";

/** What the Account page's rows say and point at, in one place (so a test can hold them, and the owner can find the one gap to fill). */

/** The address "Invite friends" shares: the public site, never the address of whatever preview or machine this runs on. */
export const SHARE_URL = "https://www.zestoxx.com";
export const SHARE_TITLE = "Zestoxx";
export const SHARE_TEXT = "Practise trading with virtual money on Zestoxx. Paper trading to learn, not a broker or advice.";

/**
 * OWNER: the address people can write to for help. LEFT EMPTY ON PURPOSE: nothing here is invented. While it is null the Account page shows no
 * "Contact us" row (and says nothing about one); set it to a real address and the row appears, as a mailto link.
 */
export const SUPPORT_EMAIL: string | null = null;

/** The version in package.json: the one "App version" row on the Account page. */
export const APP_VERSION: string = pkg.version;

/** The mailto link for the Contact row, or null while there is no address. */
export const supportHref = (email: string | null = SUPPORT_EMAIL): string | null => (email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? `mailto:${email}` : null);
