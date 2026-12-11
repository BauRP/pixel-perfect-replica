import subprocess
import unittest
from unittest.mock import patch
from scripts import gradle_central_fallback as fallback


class GradleCentralFallbackTests(unittest.TestCase):
    command = ["bash", "./gradlew", "clean", "assembleDebug", "--no-daemon", "--no-parallel"]

    def failure(self, host, status=429):
        return subprocess.CalledProcessError(
            1, self.command, output=f"Could not GET 'https://{host}/maven2/org/example/pom'. Received status code {status} from server"
        )

    @patch("scripts.gradle_central_fallback.subprocess.run")
    def test_primary_success_uses_no_mirror(self, run):
        run.return_value = subprocess.CompletedProcess(self.command, 0, stdout="")
        fallback.run_gradle(self.command, cwd="android")
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.args[0], self.command)

    @patch("scripts.gradle_central_fallback.subprocess.run")
    def test_429_switches_through_both_mirrors(self, run):
        run.side_effect = [self.failure(fallback.MIRRORS[0][1]),
                           self.failure(fallback.MIRRORS[1][1], 503),
                           subprocess.CompletedProcess(self.command, 0, stdout="")]
        fallback.run_gradle(self.command, cwd="android")
        self.assertEqual(run.call_count, 3)
        for i, mirror in enumerate(("google-us", "google-eu"), 1):
            args = run.call_args_list[i].args[0]
            self.assertEqual(args[:len(self.command)], self.command)
            self.assertIn("--init-script", args)
            self.assertIn("-Dsoundworld.maven.mirror=" + mirror, args)

    @patch("scripts.gradle_central_fallback.subprocess.run")
    def test_compile_and_other_repository_errors_do_not_retry(self, run):
        for error in (subprocess.CalledProcessError(1, self.command, output="error: cannot find symbol"),
                      self.failure("dl.google.com")):
            run.reset_mock()
            run.side_effect = error
            with self.assertRaises(subprocess.CalledProcessError):
                fallback.run_gradle(self.command, cwd="android")
            self.assertEqual(run.call_count, 1)

    @patch("scripts.gradle_central_fallback.subprocess.run")
    def test_exhaustion_preserves_failure(self, run):
        failures = [self.failure(host) for _, host in fallback.MIRRORS]
        run.side_effect = failures
        with self.assertRaises(subprocess.CalledProcessError) as raised:
            fallback.run_gradle(self.command, cwd="android")
        self.assertIs(raised.exception, failures[-1])
        self.assertEqual(run.call_count, 3)


if __name__ == "__main__":
    unittest.main()
