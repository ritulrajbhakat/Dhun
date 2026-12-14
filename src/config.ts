/** Where a visitor downloads the DHUN Local Helper. Override per deployment with VITE_HELPER_DOWNLOAD_URL. */
export const HELPER_DOWNLOAD_URL: string =
  (import.meta.env?.VITE_HELPER_DOWNLOAD_URL as string | undefined) ||
  'https://github.com/ritulrajbhakat/Dhun/releases/latest';
