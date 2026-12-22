// Prints the CORS policy for the live site's files bucket, to paste into
// Cloudflare. Browsers upload straight to the bucket, so it has to allow the
// live site's address (agency.json), and only that one, with only the method
// and header an upload uses.
//
// Usage: node scripts/storage-cors.ts
import { readFileSync } from "node:fs";

const agency = JSON.parse(
  readFileSync(new URL("../agency.json", import.meta.url), "utf8"),
) as { environments: { production_url: string } };

console.log(
  JSON.stringify(
    [
      {
        AllowedOrigins: [new URL(agency.environments.production_url).origin],
        AllowedMethods: ["PUT"],
        AllowedHeaders: ["content-type"],
        MaxAgeSeconds: 3600,
      },
    ],
    null,
    2,
  ),
);
