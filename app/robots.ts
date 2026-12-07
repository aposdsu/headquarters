import type { MetadataRoute } from "next";

// /design is the password-protected design file: never crawled or listed.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/design" },
  };
}
