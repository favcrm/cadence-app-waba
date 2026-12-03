// AOS-376 / AOS-390 / AOS-384 / AOS-431: publish one verified catalogue release
// from a tag.
//
// OIDC is the only publication path. GitHub proves this repository, workflow
// and tag; the catalogue then checks them against the reviewed publisher for
// its app id, re-verifies the uploaded bytes/digest/identity, and lists that
// exact version as `published` immediately. There is no draft review or
// promotion step, and nothing here can install, roll out a Cadence host or
// perform a customer/provider action — publication is not installation.
//
// Staged rollout: an older deployed API still stores the bundle as an unlisted
// `draft` and answers with that state. This publisher then refuses (nonzero)
// and says the candidate API must be deployed first; it never prints or
// implies a completed publication for a draft.
//
// A success receipt must echo this verified release, this workflow's repository
// and commit, and a `published` or `unchanged` status; anything else is refused
// rather than reported as a completed publication.
//
// Verify the committed WABA screen on its own contract and use portable
// inspection for other bundle content, the canonical digest and inventory.
// Native screen-operation vocabulary is not hosted admission; the catalogue
// verifies the same uploaded bytes and decides which hosted verbs it serves.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { parse as parseYaml, parseDocument } from "yaml";
import approvedOperations from "./waba-publish-operations.json" with { type: "json" };

const ROOT = resolve(import.meta.dirname, "../..");
const APP_DIR = "app";
const bundleDir = resolve(ROOT, APP_DIR);
const UPLOAD_JSON = process.env.APP_UPLOAD_JSON ?? "";
const EXPECTED_REPOSITORY = process.env.EXPECTED_REPOSITORY ?? "";
const PUBLISH_URL =
  process.env.CATALOGUE_PUBLISH_URL ?? "https://api-v2.agenticos.hk/public/apps/candidates";

function refuse(message) {
  console.error("publish refused: " + message);
  process.exit(1);
}

let destination;
try {
  destination = new URL(PUBLISH_URL);
} catch {
  refuse("a candidate endpoint URL is required");
}
if (
  destination.protocol !== "https:" ||
  destination.pathname !== "/public/apps/candidates" ||
  destination.username ||
  destination.password ||
  destination.search ||
  destination.hash
)
  refuse("only the HTTPS candidate endpoint is supported; legacy publication is unsafe");

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function bundleFiles(dir, out = {}, root = dir) {
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) bundleFiles(full, out, root);
    else out[relative(root, full).split(sep).join("/")] = readFileSync(full, "utf8");
  }
  return out;
}

function manifestDocument(text) {
  const normalized = text.replace(/^\uFEFF/, "");
  const lines = normalized.split(/\r?\n/);
  if (lines[0] !== "---") refuse("app.md must start with a --- frontmatter fence");
  const end = lines.findIndex(
    (line, index) => index > 0 && (line === "---" || line.startsWith("--- ")),
  );
  if (end < 0) refuse("app.md frontmatter has no closing --- fence");
  try {
    return parseYaml(lines.slice(1, end).join("\n"), { uniqueKeys: true });
  } catch (error) {
    return refuse(
      "app.md frontmatter is not valid YAML: " +
        (error instanceof Error ? error.message : String(error)),
    );
  }
}

/** A bounded JSON-compatible value from the parsed manifest. */
function plainJson(value, depth = 0) {
  if (depth > 16) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) {
    return value.length <= 4096 && value.every((item) => plainJson(item, depth + 1));
  }
  if (typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return false;
    const entries = Object.entries(value);
    return entries.length <= 128 && entries.every(([, item]) => plainJson(item, depth + 1));
  }
  return false;
}

function identityText(value, field, limit) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > limit ||
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f]/.test(value)
  )
    refuse(`app.md ${field} must be 1–${limit} printable characters`);
  return value;
}

// --- Manifest identity and listing -------------------------------------------
const manifest = manifestDocument(
  readFileSync(resolve(bundleDir, "app.md"), "utf8"),
);
if (!manifest || typeof manifest !== "object" || Array.isArray(manifest))
  refuse("app.md frontmatter must be a YAML mapping");
const app = identityText(manifest.app, "app", 32);
if (app !== "waba") refuse("this publisher requires app.md to name waba");
const title = identityText(manifest.title, "title", 120);
const version = identityText(manifest.version, "version", 40);
if (!/^\d+\.\d+\.\d+$/.test(version)) refuse("app.md version must be X.Y.Z");
const summary = identityText(manifest.summary, "summary", 160);
const listing = manifest.listing;
if (
  !listing ||
  typeof listing !== "object" ||
  Array.isArray(listing) ||
  Object.keys(listing).length === 0 ||
  !plainJson(listing)
)
  refuse("app.md listing must be a non-empty JSON-compatible mapping");

// The strict native enum can reject a hosted verb before checking the rest
// of screens.json or its asset facts. First prove the exact committed screen
// with the app's verifier; a native refusal alone never qualifies it.
const screenVerification = spawnSync(process.execPath, ["scripts/verify_screen.mjs"], {
  cwd: ROOT,
  stdio: ["ignore", "ignore", "inherit"],
  timeout: 30_000,
});
if (screenVerification.status !== 0) refuse("committed WABA screen failed verification");
// The source-derived inventory is not approval to broaden this app's
// authority. Check every declared verb against the reviewed WABA ceiling,
// including those after the first enum error the native inspector can see.
const admittedOperations = new Set(approvedOperations);
const { operations } = JSON.parse(readFileSync(join(bundleDir, "screens/waba/screens.json"), "utf8"));
for (const operation of operations) {
  if (!admittedOperations.has(operation)) refuse(`unreviewed WABA screen operation: ${operation}`);
}

const inspectorState = mkdtempSync(join(tmpdir(), "waba-publish-inspect-"));
let inspection;
try {
  inspection = spawnSync("cadence", ["--state-dir", inspectorState, "app", "inspect", bundleDir, "--json"], {
    encoding: "utf8",
    timeout: 30_000,
    maxBuffer: 2 * 1024 * 1024,
  });
} finally {
  rmSync(inspectorState, { recursive: true, force: true });
}
if (inspection.status !== 0 && inspection.status !== 3)
  refuse(`portable inspector failed (exit ${inspection.status ?? "unavailable"})`);
let check;
try {
  check = JSON.parse(inspection.stdout);
} catch {
  refuse("portable inspector did not emit JSON");
}
if (
  check?.schema !== 1 ||
  check.check !== "app-package-inspection/1" ||
  check.validation !== "package-integrity" ||
  check.secret_policy !== "no-host-allowlist" ||
  check.target_compatibility !== null
)
  refuse("portable inspector did not emit a package-integrity receipt");

// This is the sole native vocabulary gap in the pinned inspector. Match
// the complete error so a second screen, workflow, or other content refusal
// cannot qualify the bundle.
const hostedScreenGap = /^app is not installable — screens\/waba: screen package 'waba' failed integrity: manifest declaration: unknown variant `whatsapp\.ai_rules\.list`, expected one of `[a-z0-9._-]+`(?:, `[a-z0-9._-]+`)* at line [1-9]\d* column [1-9]\d*$/u;
const nativePassed = inspection.status === 0 && check.ok === true;
if (!nativePassed && !(
  inspection.status === 3 &&
  check.ok === false &&
  check.refusal?.code === "app_check_content" &&
  typeof check.refusal.message === "string" &&
  hostedScreenGap.test(check.refusal.message)
))
  refuse(`portable inspector rejected this bundle (${check.refusal?.code ?? "invalid receipt"})`);
if (nativePassed && (check.name !== app || check.version !== version))
  refuse("package inspection identity does not match app.md");
const digest = check.digest;
if (typeof digest !== "string" || !/^sha256:[0-9a-f]{64}$/.test(digest))
  refuse("package inspection has no canonical sha256 digest");
if (!Array.isArray(check.files) || check.files.length === 0)
  refuse("package inspection has no bundle inventory");

const inventory = new Map();
for (const entry of check.files) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry))
    refuse("package inventory entry is not an object");
  const path = entry.path;
  if (
    typeof path !== "string" ||
    !path ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  )
    refuse("package inventory path is not a normalized relative path");
  if (inventory.has(path)) refuse("package inventory repeats a path");
  if (!Number.isSafeInteger(entry.bytes) || entry.bytes < 0)
    refuse("package inventory has no byte count");
  inventory.set(path, entry.bytes);
}

// --- Bundle bytes -------------------------------------------------------------
const files = bundleFiles(bundleDir);
const paths = Object.keys(files).sort();
if (
  inventory.size !== paths.length ||
  paths.some((path) => !inventory.has(path))
)
  refuse("package inventory does not describe this bundle's files");
for (const path of paths) {
  if (inventory.get(path) !== Buffer.byteLength(files[path], "utf8"))
    refuse(`package inventory byte count differs for ${path}`);
}

// The catalogue binds a publication to the exact tag of the version it
// carries. A branch or a moved dispatch ref is not a reviewed release.
const tag = "v" + version;
if (process.env.GITHUB_REF !== "refs/tags/" + tag)
  refuse(`this release must be published from refs/tags/${tag}`);
if (!process.env.GITHUB_REPOSITORY) refuse("GITHUB_REPOSITORY is required");
if (!process.env.GITHUB_SHA) refuse("GITHUB_SHA is required");
if (EXPECTED_REPOSITORY && process.env.GITHUB_REPOSITORY !== EXPECTED_REPOSITORY)
  refuse(`this publisher belongs to ${EXPECTED_REPOSITORY}, not ${process.env.GITHUB_REPOSITORY}`);

// `APP_UPLOAD_JSON` publishes a bundle another checked script already built;
// otherwise the app directory itself is the bundle, exactly as reviewed.
const upload = UPLOAD_JSON
  ? readFileSync(resolve(UPLOAD_JSON), "utf8")
  : JSON.stringify({ files }, null, 2) + "\n";
if (Buffer.byteLength(upload) > 4 * 1024 * 1024) refuse("upload.json exceeds 4 MiB");

// Inspect the exact payload, not just APP_DIR. Duplicate/ignored JSON members
// could otherwise transfer bytes that no validator saw.
let payload;
try {
  payload = JSON.parse(upload);
  const document = parseDocument(upload, { uniqueKeys: true });
  if (document.errors.length !== 0 || document.warnings.length !== 0)
    refuse("upload.json contains ambiguous keys");
} catch {
  refuse("upload.json is not unambiguous JSON");
}
if (
  !payload ||
  typeof payload !== "object" ||
  Array.isArray(payload) ||
  Object.keys(payload).length !== 1 ||
  !payload.files ||
  typeof payload.files !== "object" ||
  Array.isArray(payload.files) ||
  Object.keys(payload.files).length !== paths.length ||
  paths.some((path) => payload.files[path] !== files[path])
)
  refuse("upload.json does not contain exactly the inspected bundle members");

// A Native content refusal can also mean a blocked credential. Its stage code
// is not a safety receipt. Scan every exact uploaded member independently,
// before either diagnostics or OIDC, with no inherited operator allowlist.
const scannerState = mkdtempSync(join(tmpdir(), "waba-publish-secrets-"));
let scanFailure = null;
try {
  for (const path of paths) {
    const scan = spawnSync("cadence", ["--state-dir", scannerState, "secret", "scan"], {
      input: payload.files[path],
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    let report = null;
    try {
      report = JSON.parse(scan.stdout ?? "");
    } catch {
      // A missing or malformed receipt never authorizes publication.
    }
    if (scan.status !== 0 || report?.blocking !== 0) {
      scanFailure =
        Number.isSafeInteger(report?.blocking) && report.blocking > 0
          ? `credential-shaped text found in ${path}`
          : `credential scanner unavailable or invalid for ${path}`;
      break;
    }
  }
} finally {
  rmSync(scannerState, { recursive: true, force: true });
}
if (scanFailure !== null) refuse(scanFailure);
const uploadSha256 = sha256(upload);

const artifact = `marketplace/releases/${app}/${version}/upload.json`;
const entry = {
  id: app,
  app,
  version,
  title,
  summary,
  listing,
  // Overwritten by the catalogue with the token's own repository/commit; never
  // trusted from here.
  source: { repo: process.env.GITHUB_REPOSITORY, commit: process.env.GITHUB_SHA, path: APP_DIR },
  artifact: { path: artifact, sha256: uploadSha256 },
  digest,
  // No host-compatibility claim. The catalogue verifies the actual uploaded
  // members and their hosted operation/storage contracts before listing.
};

if (process.env.DRY_RUN === "1") {
  console.log(
    JSON.stringify(
      {
        entry,
        uploadSha256,
        ref: process.env.GITHUB_REF,
        native: { ok: check.ok, refusal: check.refusal?.code ?? null },
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

// --- Trusted publication -------------------------------------------------------
if (!process.env.ACTIONS_ID_TOKEN_REQUEST_URL || !process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN)
  refuse("GitHub OIDC is required; this repository has no long-lived catalogue token");

const requestUrl = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
requestUrl.searchParams.set("audience", "agenticos-catalogue");
const tokenResponse = await fetch(requestUrl, {
  headers: { authorization: `Bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
});
if (!tokenResponse.ok) refuse("OIDC token request failed: " + tokenResponse.status);
const { value } = await tokenResponse.json();
if (typeof value !== "string" || value.length === 0) refuse("OIDC token request returned no token");

const response = await fetch(PUBLISH_URL, {
  method: "POST",
  redirect: "error",
  headers: { "content-type": "application/json", authorization: `Bearer ${value}` },
  body: JSON.stringify({ upload, entry }),
});
const result = await response.json().catch(() => null);
if (!response.ok || !result || result.ok !== true)
  refuse("catalogue refused the release (" + response.status + "): " + JSON.stringify(result));

// The catalogue lists a verified release as `published`; anything else is not
// a completed publication. An older deployed API still answers `draft` and
// stored the bundle unlisted, so the rollout gate is an explicit refusal, not
// a warning on a green workflow.
const data = result.data;
const publication = data?.publication;
if (publication === "draft")
  refuse(
    "the deployed catalogue API stored this release as an unlisted draft; " +
      "deploy the candidate API that lists verified releases, then publish again",
  );
if (publication !== "published")
  refuse(
    "the catalogue did not confirm a listed publication: " +
      JSON.stringify(publication ?? null),
  );
if (data.id !== app || data.version !== version || data.digest !== digest)
  refuse("the catalogue confirmed a different release than this verified bundle");
// The success message claims this workflow's provenance, so the catalogue must
// echo the repository and commit it derived from the OIDC token.
if (data.repository !== process.env.GITHUB_REPOSITORY || data.commit !== process.env.GITHUB_SHA)
  refuse("the catalogue confirmed a different repository or commit than this workflow");
// Only a fresh listing or an exact idempotent replay is a completed
// publication; an absent or unknown status is not.
if (data.status !== "published" && data.status !== "unchanged")
  refuse("the catalogue did not confirm a publication status: " + JSON.stringify(data.status ?? null));

console.log(JSON.stringify(result, null, 2));
const listed =
  data.status === "unchanged"
    ? "already listed from this exact repository, commit and digest"
    : "published to the catalogue directory";
console.log(
  [
    `${app} ${version} is ${listed} (publication: published).`,
    `Digest ${digest}; upload sha256 ${uploadSha256}.`,
    "The catalogue listed this exact version after re-verifying the uploaded bytes, digest and identity.",
    "No native execution or host-compatibility claim was made.",
    "Listing is not installation: a hosted tenant installs exactly this digest",
    "through its owner's consent-aware install or update path. No token here",
    "rolls out a Cadence host or performs a customer/provider action.",
  ].join("\n"),
);
