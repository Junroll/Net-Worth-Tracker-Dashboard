import json
import unittest
from pathlib import Path

from desktop import PLATFORMS, approve, build_lab, runners

MAIN = "refs/heads/main"
DEV = "refs/heads/lumen-dev"


class ReleaseTest(unittest.TestCase):
    def test_triggers(self):
        for message in ("ordinary", "4.0.0", "[build desktop]", "docs\n\n[build lab]"):
            self.assertFalse(build_lab("push", DEV, message))
        self.assertTrue(build_lab("push", DEV, "change [build lab]\nbody"))
        self.assertFalse(build_lab("push", MAIN, "[build lab]"))
        self.assertTrue(build_lab("workflow_dispatch", MAIN, ""))
        self.assertTrue(build_lab("workflow_dispatch", DEV, ""))
        self.assertFalse(build_lab("workflow_dispatch", "refs/tags/main", ""))

    def test_dispatch_and_permissions(self):
        workflows = Path(".github/workflows")
        lab = (workflows / "lab.yml").read_text()
        package = (workflows / "package.yml").read_text()
        publish = (workflows / "desktop.yml").read_text()
        for forbidden in ("secrets", "contents: write", "gh release", "updates:sign",
                          "TAURI_SIGNING", "LUMEN_RELEASE_TOKEN", "environment: production"):
            self.assertNotIn(forbidden, lab + package)
        self.assertNotIn("paths:", lab)
        self.assertIn("refs/heads/lumen-dev", lab)
        self.assertIn("retention-days: 30", package)
        self.assertIn("environment: production", publish)
        self.assertNotIn("push:", publish)
        self.assertIn("workflow_dispatch:", publish)
        self.assertEqual(len(runners("All platforms")), 4)
        for platform, host in PLATFORMS.items():
            self.assertIn("- " + platform, lab)
            self.assertEqual(runners(platform), [host])
        with self.assertRaises(KeyError):
            runners("unsupported")

    def test_feed(self):
        # This check needs the full repository, outside the browser-only Docker image.
        root = Path("src/frontend/src-tauri")
        feed = "https://github.com/Junroll/lumen-releases/releases"
        config = json.loads((root / "tauri.conf.json").read_text())
        self.assertEqual(config["plugins"]["updater"]["endpoints"], [feed + "/latest/download/latest.json"])
        self.assertTrue(config["plugins"]["updater"]["requireSignedVersion"])
        self.assertIn('"' + feed + '"', (root / "src/updates.rs").read_text())
        publish = Path(".github/workflows/desktop.yml").read_text()
        self.assertIn("GH_REPO: Junroll/lumen-releases", publish)
        self.assertIn("secrets.LUMEN_RELEASE_TOKEN", publish)
        self.assertNotIn('--target "$GITHUB_SHA"', publish)

    def test_approval(self):
        version = "3.11.1"
        inputs = ["workflow_dispatch", MAIN, "head", "head", "head", version, version]
        approve(*inputs)
        for i, wrong in enumerate(("push", DEV, "stale", "other", "new", "4.0.0", "")):
            with self.assertRaises(ValueError):
                approve(*inputs[:i], wrong, *inputs[i+1:])


if __name__ == "__main__":
    unittest.main()
