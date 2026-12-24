// Files go from the browser straight to a service. Where a mock takes that
// service's place, the browser is given an address on HQ itself instead, which
// the content security policy allows already.

const PATH = "/test/mocks/outside/";

/** Where a browser reaches the mock that answers `url`. */
export const forBrowser = (url: string): string =>
  PATH + url.slice("https://".length);

/** The service's own address a browser's one stands for, or null for any other. */
export const outsideAddress = (address: string): string | null =>
  address.startsWith(PATH) ? `https://${address.slice(PATH.length)}` : null;
