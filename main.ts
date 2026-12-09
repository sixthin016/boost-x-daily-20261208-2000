// boost-x-daily-20261208-2000 — POSTS.json validator / canonicalizer.
//
// The entry hands in up to four X posts (quotes or direct replies to
// @makefunai pool posts). This program reads POSTS.json, checks every
// address, and writes the canonical list to out/posts.json.
//
// Rules enforced here:
//   - each address is an http(s) link to x.com or twitter.com
//     (www. and mobile. hosts are accepted and folded away);
//   - path is /<handle>/status/<id> or /i/web/status/<id>;
//   - handle is 1-15 word characters, id is 15-25 digits;
//   - at most 4 posts, no repeated post id (even across hosts),
//     all posts from one account (an /i/web/status/ link carries no
//     handle, so it is exempt from the one-account rule);
//   - output is sorted by post id, so two runs are byte-identical.
//
// Flags: --in <file> (default POSTS.json), --out <dir> (default out,
// or $MAKEFUN_OUTPUT_DIR), --strict (an empty list fails instead of
// passing with a warning), --help. Anything else fails.
// Exit 0 on success, 1 on any validation problem.
// Standard library only; no network, no clock, no secrets.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = `Usage: node main.ts [--in <posts.json>] [--out <dir>] [--strict] [--help]

Reads POSTS.json ({"posts": ["https://x.com/<handle>/status/<id>", ...]}),
validates the addresses, and writes the canonical list to <dir>/posts.json.
`;

type Parsed = { handle: string | null; id: string; url: string };

function die(message: string): never {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

function parseArgs(argv: string[]): { input: string; output: string; strict: boolean } {
  let input = fileURLToPath(new URL("./POSTS.json", import.meta.url));
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? "out";
  let strict = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      process.stdout.write(USAGE);
      process.exit(0);
    } else if (arg === "--strict") {
      strict = true;
    } else if (arg === "--in") {
      const next = argv[++i];
      if (next === undefined) die("--in needs a file path");
      input = next;
    } else if (arg === "--out") {
      const next = argv[++i];
      if (next === undefined) die("--out needs a directory");
      output = next;
    } else if (arg.startsWith("--in=")) {
      input = arg.slice("--in=".length) || die("--in= needs a file path");
    } else if (arg.startsWith("--out=")) {
      output = arg.slice("--out=".length) || die("--out= needs a directory");
    } else {
      die(`unknown flag: ${arg}`);
    }
  }
  return { input, output, strict };
}

function canonical(raw: unknown): Parsed {
  if (typeof raw !== "string" || raw.trim() === "") {
    die("every entry in posts must be a non-empty string URL");
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    die(`not a URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    die(`scheme must be http or https: ${raw}`);
  }
  const host = parsed.hostname.toLowerCase().replace(/^(www|mobile)\./, "");
  if (host !== "x.com" && host !== "twitter.com") {
    die(`host must be x.com or twitter.com: ${raw}`);
  }
  const parts = parsed.pathname.split("/").filter((p) => p !== "");
  let handle: string | null = null;
  let id: string | undefined;
  if (parts.length === 3 && parts[1] === "status" && /^[A-Za-z0-9_]{1,15}$/.test(parts[0])) {
    handle = parts[0];
    id = parts[2];
  } else if (
    parts.length === 4 &&
    parts[0] === "i" &&
    parts[1] === "web" &&
    parts[2] === "status"
  ) {
    // /i/web/status/<id> carries no handle; keep it verbatim.
    id = parts[3];
  } else {
    die(`path must be /<handle>/status/<id> or /i/web/status/<id>: ${raw}`);
  }
  if (id === undefined || !/^\d{15,25}$/.test(id)) {
    die(`post id must be 15-25 digits: ${raw}`);
  }
  const url =
    handle === null
      ? `https://x.com/i/web/status/${id}`
      : `https://x.com/${handle}/status/${id}`;
  return { handle, id, url };
}

function main(): void {
  const { input, output, strict } = parseArgs(process.argv.slice(2));
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(input, "utf8"));
  } catch (err) {
    die(`cannot read ${input}: ${(err as Error).message}`);
  }
  if (
    typeof doc !== "object" ||
    doc === null ||
    !Array.isArray((doc as { posts?: unknown }).posts)
  ) {
    die(`${input} must be an object with a "posts" array`);
  }
  const rawPosts = (doc as { posts: unknown[] }).posts;
  if (rawPosts.length === 0 && strict) {
    die("no posts listed (drop --strict to allow an empty list)");
  }
  if (rawPosts.length > 4) {
    die(`at most 4 posts, got ${rawPosts.length}`);
  }
  const parsed = rawPosts.map(canonical);
  const seenIds = new Set<string>();
  for (const p of parsed) {
    if (seenIds.has(p.id)) die(`duplicate post id: ${p.id}`);
    seenIds.add(p.id);
  }
  const handles = new Set(
    parsed.map((p) => p.handle).filter((h): h is string => h !== null),
  );
  if (handles.size > 1) {
    die(`posts must come from one account, got: ${[...handles].join(", ")}`);
  }
  if (rawPosts.length < 4) {
    process.stderr.write(`warning: only ${rawPosts.length} of 4 posts listed\n`);
  }
  parsed.sort((a, b) =>
    BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0,
  );
  mkdirSync(output, { recursive: true });
  const outPath = join(output, "posts.json");
  writeFileSync(
    outPath,
    `${JSON.stringify({ posts: parsed.map((p) => p.url) }, null, 2)}\n`,
  );
  process.stdout.write(`wrote ${parsed.length} post(s) to ${outPath}\n`);
}

main();
