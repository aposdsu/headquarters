import { DurableObject } from "cloudflare:workers";

/**
 * Will read the page behind a link, one object for each address. It's here,
 * empty, because going back to an older version of the service can't cross the
 * one that added a class.
 */
export class LinkReader extends DurableObject {}
