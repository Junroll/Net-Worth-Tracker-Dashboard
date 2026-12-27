"""Release gates. Read only the checked-out revision and the GitHub event."""
import json
import os
import re
import subprocess
import sys
import tomllib
from datetime import UTC, datetime
from pathlib import Path

PLATFORMS = {
    "macOS Apple Silicon": "macos-26",
    "macOS Intel": "macos-26-intel",
    "Windows x64": "windows-latest",
    "Linux Debian amd64": "ubuntu-24.04",
}


def runners(platform):
    if platform == "All platforms":
        return list(PLATFORMS.values())
    return [PLATFORMS[platform]]


def build_lab(event, ref, message):
    if event == "workflow_dispatch":
        return ref in ("refs/heads/main", "refs/heads/lumen-dev")
    return (event == "push" and ref == "refs/heads/lumen-dev"
            and "[build lab]" in message.partition("\n")[0])


def manifest():
    frontend = Path("src/frontend")
    lock = json.loads((frontend / "package-lock.json").read_text())
    version = json.loads((frontend / "package.json").read_text())["version"]
    cargo = tomllib.loads((frontend / "src-tauri/Cargo.toml").read_text())
    backend = tomllib.loads(Path("src/backend/pyproject.toml").read_text())
    packages = tomllib.loads(Path("src/backend/uv.lock").read_text())["package"]
    backend_lock, = [p for p in packages if p["name"] == backend["project"]["name"]]
    tauri = json.loads((frontend / "src-tauri/tauri.conf.json").read_text())
    if {version, lock["version"], lock["packages"][""]["version"], cargo["package"]["version"],
        backend["project"]["version"], backend_lock["version"], tauri.get("version", version)} != {version}:
        raise ValueError("Inconsistent release versions")
    if not re.fullmatch(r"\d+\.\d+\.\d+", version):
        raise ValueError("Expected a numeric release version")
    notes = Path("docs/CHANGELOG.md").read_text(encoding="utf-8")
    sections = re.findall(r"^## \[" + re.escape(version) + r"\][^\n]*\n(.*?)(?=^## |\Z)", notes, re.M | re.S)
    if len(sections) != 1 or not sections[0].strip():
        raise ValueError("Supply one non-empty release entry for " + version)
    return version


def approve(event, ref, sha, head, tip, version, confirmation):
    if (event != "workflow_dispatch" or ref != "refs/heads/main"
            or not sha == head == tip or version != confirmation):
        raise ValueError("Select the current main commit and enter its exact version")


def git(*args):
    return subprocess.check_output(["git", *args], text=True, encoding="utf-8").strip()


def gate(edition):
    env = os.environ
    head = git("rev-parse", "HEAD")
    event, ref = env["GITHUB_EVENT_NAME"], env["GITHUB_REF"]
    if edition == "production":
        version = manifest()
        tip = git("ls-remote", "origin", "refs/heads/main").split()[0]
        approve(event, ref, env["GITHUB_SHA"], head, tip, version, env["CONFIRM"])
        if not env.get("LUMEN_UPDATE_PUBLIC_KEY"):
            raise ValueError("Missing production public key")
        tags = git("ls-remote", "--tags", "https://github.com/Junroll/lumen-releases.git",
                   f"refs/tags/v{version}")
        if tags:
            raise ValueError("Release tag already exists. Never replace a published version.")
        platforms = runners("All platforms")
    elif edition == "lab":
        if not build_lab(event, ref, git("log", "-1", "--format=%B")):
            return
        if event == "push" and head != env["GITHUB_SHA"]:
            raise ValueError("Unexpected development revision")
        platforms = runners(env.get("PLATFORM") or "All platforms")
    else:
        raise ValueError("Unknown edition")
    with open(env["GITHUB_OUTPUT"], "a") as output:
        print("source=" + head, file=output)
        print("platforms=" + json.dumps(platforms), file=output)
        print("built=" + datetime.now(UTC).isoformat(timespec="seconds"), file=output)
    print("Verified", edition, head, platforms)


if __name__ == "__main__":
    gate(sys.argv[1])
