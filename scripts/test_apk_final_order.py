"""Keep APK delivery last after developer-side workflows, without trusting their artifacts."""
from pathlib import Path
import re
import subprocess
import unittest

ROOT = Path(__file__).resolve().parents[1]
WF = ROOT / ".github/workflows"
TECHNICAL = ("fermata-mnn.yml", "fermata-host-compare.yml", "fermata-text-only-candidate.yml")

class ApkFinalOrder(unittest.TestCase):
    def test_technical_completions_schedule_final_apk_and_pure_changes_do_not_duplicate(self):
        apk = (WF/"android_build.yml").read_text()
        trigger = apk.split("  workflow_run:\n", 1)[1].split("  workflow_dispatch:", 1)[0]
        ignored = apk.split("    paths-ignore:\n",1)[1].split("  workflow_run:",1)[0]
        for filename in TECHNICAL:
            source = (WF/filename).read_text()
            name = re.search(r"^name: (.+)$",source,re.M).group(1)
            self.assertIn("      - '"+name+"'",trigger)
            paths = source.split("    paths:\n",1)[1].split("  workflow_dispatch:",1)[0]
            for line in paths.splitlines():
                if line.strip().startswith("- "):
                    self.assertIn(line,ignored,filename)
        self.assertIn("types: [completed]",trigger)
        self.assertIn("branches: [main]",trigger)
        self.assertNotIn("      - 'Android APK'",trigger)
        self.assertIn("github.event.workflow_run.head_repository.full_name == github.repository",apk)
        self.assertIn("github.event.workflow_run.head_branch == 'main'",apk)
        self.assertIn("github.event.workflow_run.event == 'push'",apk)
        self.assertIn("github.event.workflow_run.event == 'workflow_dispatch'",apk)
        self.assertIn("ref: ${{ github.sha }}",apk)
        self.assertIn("Скачать APK SoundWorld AR",apk)
        self.assertNotIn("actions/download-artifact",apk)
        self.assertIn("scripts.test_apk_final_order",apk)

    def test_diagnostic_delivery_does_not_claim_live_music(self):
        source=(ROOT/"scripts/publish_apk_release.sh").read_text()
        self.assertIn("Скачать APK SoundWorld AR",source)
        self.assertIn("музыкальный комплект Fermata/MNN не включён",source)
        self.assertIn("Refusing to publish a music runtime through the diagnostic APK channel",source)
        self.assertEqual(subprocess.run(["bash","-n",str(ROOT/"scripts/publish_apk_release.sh")]).returncode,0)
        adapter=(ROOT/"src/lib/sw/fermata-native.ts").read_text()
        self.assertIn("startLiveSession:unavailableForPackage",adapter)
        self.assertIn("checkAvailability:unavailableForPackage",adapter)
        self.assertIn("message:explainFermataAvailability(await inspectFermataPackage())",adapter)
        self.assertIn('generationReady:false',adapter)
        notice=(ROOT/"src/lib/sw/notify.ts").read_text()
        self.assertIn('r.message.startsWith("Fermata/MNN:")',notice)
