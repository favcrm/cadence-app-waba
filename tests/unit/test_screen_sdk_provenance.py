"""Independent CRM-1 acceptance (copied for WABA-1): the real CI gate refuses a development SDK."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]


class ScreenSdkProvenanceAcceptance(unittest.TestCase):
    def test_development_sdk_refused_before_extraction_or_toolchain(self):
        pin = json.loads((ROOT / "screen-ui.lock.json").read_text())
        pin["source"] = {"kind": "working-tree", "sourceSha": None}
        with tempfile.TemporaryDirectory(prefix="waba-sdk-refusal-") as directory:
            stage = Path(directory)
            (stage / "screen-ui.lock.json").write_text(json.dumps(pin))
            output = stage / "github-output"
            result = subprocess.run(
                [sys.executable, ROOT / ".github/scripts/extract-screen-ui.py"],
                text=True,
                capture_output=True,
                cwd=stage,
                env={**os.environ, "GITHUB_OUTPUT": str(output)},
                timeout=10,
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(
                "Release requires committed SDK provenance; development/null refused",
                result.stderr,
            )
            self.assertFalse((stage / ".cadence-ui").exists())
            self.assertFalse(output.exists(), "refused SDK must not emit toolchain inputs")


if __name__ == "__main__":
    unittest.main()
