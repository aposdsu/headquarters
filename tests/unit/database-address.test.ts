import { spawnSync } from "node:child_process";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifiedAddress } from "@/server/db/address.ts";

// The database's certificate is checked whatever Neon's address says, by the
// app and the scripts (pg) and by the backup (psql and pg_dump).

const host = "postgresql://hq:pw@ep-example-pooler.us-west-2.aws.neon.tech/hq";
const local = "postgres://app:app@localhost:5432/app";

describe("The address pg is given", () => {
  afterEach(() => vi.restoreAllMocks());

  it("asks for a full check in place of each mode pg stops checking", () => {
    for (const mode of ["prefer", "require", "verify-ca"]) {
      expect(
        verifiedAddress(`${host}?sslmode=${mode}&channel_binding=require`),
      ).toBe(`${host}?sslmode=verify-full&channel_binding=require`);
      expect(verifiedAddress(`${host}?a=b&sslmode=${mode}`)).toBe(
        `${host}?a=b&sslmode=verify-full`,
      );
    }
  });

  it("leaves every other address as it is", () => {
    for (const address of [
      local,
      `${local}?sslmode=disable`,
      `${host}?sslmode=verify-full`,
      `${host}?uselibpqcompat=true&sslmode=require`,
    ]) {
      expect(verifiedAddress(address)).toBe(address);
    }
  });

  it("connects with the certificate checked, and without pg's warning", () => {
    const warned = vi.spyOn(process, "emitWarning").mockReturnValue();
    const client = new pg.Client({
      connectionString: verifiedAddress(`${host}?sslmode=require`),
    });
    expect(client.ssl).toBeTruthy();
    expect(client.ssl).not.toHaveProperty("rejectUnauthorized");
    expect(client.ssl).not.toHaveProperty("checkServerIdentity");
    expect(warned).not.toHaveBeenCalled();
  });
});

describe("The address the backup uses", () => {
  const given = (address: string) => {
    const r = spawnSync(
      "bash",
      [
        "-c",
        'source scripts/backup/address.sh; printf "%s %s" "$DATABASE_URL" "${PGSSLROOTCERT:-none}"',
      ],
      { env: { ...process.env, DATABASE_URL: address }, encoding: "utf8" },
    );
    expect(r.status, r.stderr).toBe(0);
    return r.stdout;
  };

  it("checks the server against the trusted authorities", () => {
    expect(given(`${host}?sslmode=require&channel_binding=require`)).toBe(
      `${host}?sslmode=verify-full&channel_binding=require system`,
    );
    expect(given(`${host}?channel_binding=require&sslmode=require`)).toBe(
      `${host}?channel_binding=require&sslmode=verify-full system`,
    );
    expect(given(`${host}?sslmode=verify-full`)).toBe(
      `${host}?sslmode=verify-full system`,
    );
  });

  it("leaves a database on this computer alone", () => {
    expect(given(local)).toBe(`${local} none`);
  });
});
