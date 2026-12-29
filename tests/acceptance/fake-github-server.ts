// A fake GitHub for the bug report tests. Not a test file. Playwright's web
// server runs it with
//   PORT=<port> node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-github-server.ts
// and waits on GET /__fake/health. Vitest imports startFakeGitHub and runs it
// in the test process. The app talks to it instead of api.github.com when
// GITHUB_TEST_URL points here.
//
// GitHub's side, with GitHub's paths:
//   GET  /repos/{owner}/{name}/installation           app JWT -> {id}
//   POST /app/installations/{id}/access_tokens              app JWT -> {token, expires_at}
//   POST /repos/{owner}/{name}/issues                 installation token -> {number, html_url}
//   GET  /repos/{owner}/{name}/issues                 installation token -> issues, newest first  (counted as a github read)
//     (labels, state, per_page and page; only open ones unless state=all)
//   GET  /{owner}/{name}/issues/{number}              the issue's page (html_url)
// The app JWT must be RS256, signed with the test private key, with the test app
// id as its issuer and no more than 10 minutes long.
// Reads the Services page makes (no auth needed; an installation token is accepted):
//   GET  /repos/{owner}/{name}/actions/runs?per_page=N    -> {total_count, workflow_runs}   (github)
//   GET  /search/issues?q=...                             -> {total_count, incomplete_results, items}  (github)
//   GET  /repos/{owner}/{name}/commits/{ref}/status       -> {state, statuses:[Vercel], sha}  (vercel)
//   GET  /repos/{owner}/{name}/commits?sha=main&per_page=N -> [{sha, commit}]                 (vercel)
// The tests' control API:
//   GET  /__fake/issues      every issue filed: {number, title, body, labels, html_url}
//   GET  /__fake/reads?service=github|vercel   how many of those reads were made
// Set `dropLabels` (in-process only) to file issues without their labels and say nothing, as GitHub
// does when the app may not set them.
// Creating an issue whose title or body holds "[github-down]" answers 503, so
// one test can see GitHub down without affecting tests running beside it.
import { generateKeyPairSync, createPublicKey, verify } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export const GITHUB_APP_ID = "424242";
export const GITHUB_APP_REPOSITORY = "example-org/hq";

// Made fresh for each run, so no private key is ever committed. It's kept in
// the environment so the process that imports this file and the servers it
// starts share one pair.
export const GITHUB_APP_PRIVATE_KEY = (process.env.FAKE_GITHUB_PRIVATE_KEY ??=
  generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  }).privateKey);

export const DOWN_MARKER = "[github-down]";

export type FakeIssue = {
  number: number;
  title: string;
  body: string;
  labels: string[];
  html_url: string;
  closed?: boolean;
};

const REPO = `/repos/${GITHUB_APP_REPOSITORY}`;
const INSTALLATION = 777;

function validAppToken(token: string): boolean {
  const [head, claims, signature] = token.split(".");
  if (!signature) return false;
  try {
    const part = (s: string) => JSON.parse(Buffer.from(s, "base64url") + "");
    const { alg } = part(head);
    const { iss, iat, exp } = part(claims);
    return (
      alg === "RS256" &&
      String(iss) === GITHUB_APP_ID &&
      exp > iat &&
      exp - iat <= 660 &&
      verify(
        "RSA-SHA256",
        Buffer.from(`${head}.${claims}`),
        createPublicKey(GITHUB_APP_PRIVATE_KEY),
        Buffer.from(signature, "base64url"),
      )
    );
  } catch {
    return false;
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
}

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

/**
 * Starts the fake on `port` (0: any free port). Set `down` to make every
 * GitHub call answer 503, `loseAnswer` to have the next issue filed but its
 * answer never arrive, and `dropLabels` to have issues filed with no labels.
 */
export async function startFakeGitHub(port = 0) {
  const issues: FakeIssue[] = [];
  const tokens = new Set<string>();
  const reads = { github: 0, vercel: 0 };
  const fake = {
    url: "",
    issues,
    down: false,
    loseAnswer: false,
    dropLabels: false,
    close: async () => {},
  };

  const server = createServer(async (req, res) => {
    const { pathname: path, searchParams: query } = new URL(
      req.url ?? "/",
      "http://localhost",
    );
    const method = req.method ?? "GET";
    const bearer = /^(?:Bearer|token) (.+)$/i.exec(
      req.headers.authorization ?? "",
    )?.[1];
    try {
      if (path === "/__fake/health") return send(res, 200, { ok: true });
      if (path === "/__fake/issues") return send(res, 200, issues);
      if (new RegExp(`^/${GITHUB_APP_REPOSITORY}/issues/\\d+$`).test(path)) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(
          '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Issue</title></head><body><main><h1>Issue</h1></main></body></html>',
        );
      }
      if (path === "/__fake/reads")
        return send(res, 200, {
          reads: reads[query.get("service") as "github" | "vercel"] ?? 0,
        });
      if (fake.down) return send(res, 503, { message: "Service unavailable" });

      if (method === "GET") {
        const ago = (minutes: number) =>
          new Date(Date.now() - minutes * 60_000).toISOString();
        if (/^\/repos\/[^/]+\/[^/]+\/actions\/runs$/.test(path)) {
          reads.github += 1;
          const run = (n: number, conclusion: string) => ({
            name: "CI",
            display_title: `Change number ${n}`,
            status: "completed",
            conclusion,
            created_at: ago(n * 60 + 5),
            run_started_at: ago(n * 60 + 4),
            updated_at: ago(n * 60),
            html_url: `http://${req.headers.host}/${GITHUB_APP_REPOSITORY}/actions/runs/${n}`,
          });
          return send(res, 200, {
            total_count: 3,
            workflow_runs: [
              run(1, "success"),
              run(2, "success"),
              run(3, "failure"),
            ],
          });
        }
        if (path === "/search/issues") {
          reads.github += 1;
          return send(res, 200, {
            total_count: 0,
            incomplete_results: false,
            items: [],
          });
        }
        if (/^\/repos\/[^/]+\/[^/]+\/commits\/[^/]+\/status$/.test(path)) {
          reads.vercel += 1;
          return send(res, 200, {
            state: "success",
            sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
            statuses: [
              {
                context: "Vercel",
                state: "success",
                target_url: "https://vercel.example.test/deployments/1",
                description: "Deployment has completed",
                created_at: ago(30),
              },
            ],
          });
        }
        if (/^\/repos\/[^/]+\/[^/]+\/commits$/.test(path)) {
          reads.vercel += 1;
          return send(res, 200, [
            {
              sha: "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678",
              commit: {
                message: "Change the thing\n\nMore detail",
                committer: { date: ago(35) },
              },
            },
          ]);
        }
      }

      const installation = method === "GET" && path === `${REPO}/installation`;
      const tokenRequest =
        method === "POST" &&
        path === `/app/installations/${INSTALLATION}/access_tokens`;
      if (installation || tokenRequest) {
        if (!bearer || !validAppToken(bearer))
          return send(res, 401, { message: "Bad credentials" });
        if (installation) return send(res, 200, { id: INSTALLATION });
        const token = `ghs_fake_${tokens.size + 1}`;
        tokens.add(token);
        return send(res, 201, {
          token,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        });
      }
      if (method === "GET" && path === `${REPO}/issues`) {
        if (!bearer || !tokens.has(bearer))
          return send(res, 401, { message: "Bad credentials" });
        reads.github += 1;
        const label = query.get("labels");
        const size = Number(query.get("per_page") ?? 30);
        const from = (Number(query.get("page") ?? 1) - 1) * size;
        return send(
          res,
          200,
          issues
            .filter((i) => !label || i.labels.includes(label))
            .filter((i) => query.get("state") === "all" || !i.closed)
            .reverse()
            .slice(from, from + size),
        );
      }
      if (method === "POST" && path === `${REPO}/issues`) {
        if (!bearer || !tokens.has(bearer))
          return send(res, 401, { message: "Bad credentials" });
        const { title, body, labels } = JSON.parse(await readBody(req));
        if (`${title}\n${body}`.includes(DOWN_MARKER))
          return send(res, 503, { message: "Service unavailable" });
        const number = issues.length + 1;
        const html_url = `http://${req.headers.host}/${GITHUB_APP_REPOSITORY}/issues/${number}`;
        issues.push({
          number,
          title: title ?? "",
          body: body ?? "",
          labels: fake.dropLabels ? [] : (labels ?? []),
          html_url,
        });
        if (fake.loseAnswer) {
          fake.loseAnswer = false;
          return void req.socket.destroy();
        }
        return send(res, 201, { number, html_url });
      }
      send(res, 404, { message: "Not Found" });
    } catch (error) {
      console.error(error);
      send(res, 500, { message: "fake github failed" });
    }
  });
  await new Promise<void>((resolve) => server.listen(port, resolve));
  fake.url = `http://localhost:${(server.address() as AddressInfo).port}`;
  fake.close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  return fake;
}

// Run directly (not imported): serve on PORT.
if (process.argv[1]?.endsWith("fake-github-server.ts")) {
  void startFakeGitHub(Number(process.env.PORT ?? 3106)).then((fake) =>
    console.log(`Fake GitHub on ${fake.url}`),
  );
}
