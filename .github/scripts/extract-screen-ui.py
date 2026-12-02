import hashlib
import json
import os
import re
import stat
import tarfile
from pathlib import Path


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON field")
        result[key] = value
    return result


def read_json(path):
    return json.loads(Path(path).read_text(), object_pairs_hook=unique_object)


def canonical(name):
    return (isinstance(name, str) and bool(name) and "\\" not in name
            and all(part not in ("", ".", "..") for part in name.split("/")))


pin = read_json("screen-ui.lock.json")
source = pin["source"]
if source["kind"] != "commit" or not re.fullmatch(r"[0-9a-f]{40}", source.get("sourceSha") or ""):
    raise ValueError("Release requires committed SDK provenance; development/null refused")
package = read_json("package.json")
node, pnpm = pin["toolchain"]["node"], pin["toolchain"]["pnpm"]
if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", node) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", pnpm):
    raise ValueError("Exact Node/pnpm versions required")
if package["packageManager"] != "pnpm@" + pnpm:
    raise ValueError("SDK/app pnpm pin mismatch")
archive = pin["archive"]
if not re.fullmatch(r"cadence-screen-ui-[0-9]+\.[0-9]+\.[0-9]+\.tgz", archive["filename"]):
    raise ValueError("Invalid SDK archive filename")
sdk = Path(".cadence-ui")
path = sdk / archive["filename"]
if sdk.is_symlink() or not stat.S_ISREG(path.lstat().st_mode):
    raise ValueError("SDK archive must be a regular local file")
if package["dependencies"]["@cadence/screen-ui"] != "file:" + path.as_posix():
    raise ValueError("SDK dependency/archive mismatch")
data = path.read_bytes()
if len(data) != archive["bytes"] or hashlib.sha256(data).hexdigest() != archive["sha256"]:
    raise ValueError("SDK archive integrity mismatch")
expected = set()
for item in pin["artifacts"]:
    name = item["path"]
    if not canonical(name) or "package/" + name in expected:
        raise ValueError("Invalid/duplicate declared SDK member")
    expected.add("package/" + name)
if not expected or os.path.lexists(sdk / "package"):
    raise ValueError("SDK extraction requires declared members and an empty destination")
with tarfile.open(path, "r:gz") as tf:
    members = tf.getmembers()
    seen, regular, total = set(), set(), 0
    for member in members:
        name = member.name.rstrip("/")
        if not canonical(name) or name.split("/")[0] != "package" or name in seen:
            raise ValueError("Invalid/duplicate SDK archive path")
        seen.add(name)
        if member.isdir():
            if member.name not in (name, name + "/") or not any(p.startswith(name + "/") for p in expected):
                raise ValueError("Undeclared SDK directory")
        elif member.isreg() and member.name == name and name in expected and member.size <= 2097152:
            regular.add(name)
            total += member.size
        else:
            raise ValueError("SDK payload must contain only declared regular files; links refused")
    if regular != expected or total > 4194304:
        raise ValueError("Missing/oversized SDK archive members")
    for member in members:
        if member.isreg():
            target = sdk / member.name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("xb") as output, tf.extractfile(member) as payload:
                output.write(payload.read())
with open(os.environ["GITHUB_OUTPUT"], "a") as output:
    output.write(f"node={node}\npnpm={pnpm}\n")
