"""Bounded Gradle Central fallback: exact same dependency coordinates."""
from pathlib import Path
import re
import subprocess

MIRRORS = (
    ("central", "repo.maven.apache.org"),
    ("google-us", "maven-central.storage-download.googleapis.com"),
    ("google-eu", "maven-central-eu.storage-download.googleapis.com"),
)
INIT = Path(__file__).resolve().with_name("maven-central-mirror.init.gradle")
NETWORK = re.compile(
    r"(?:status code|HTTP)\s+(?:429|500|502|503|504)\b|"
    r"Read timed out|Connect timed out|Connection reset|"
    r"Could not find [^\n]+\.", re.IGNORECASE
)


def retryable(log, host):
    # Require evidence of the selected Central endpoint, not arbitrary
    # compiler, Google Android Maven, signing or verification failures.
    return bool(re.search(r"https://" + re.escape(host) + r"/maven2(?:/|\b)", log)
                and NETWORK.search(log)
                and re.search(r"Could not (?:GET|HEAD|resolve|find)|Searched in the following locations", log, re.I))


def run_gradle(command, *, cwd):
    for index, (name, host) in enumerate(MIRRORS):
        args = list(command)
        if index:
            args += ["--init-script", str(INIT), "-Dsoundworld.maven.mirror=" + name]
        try:
            result = subprocess.run(args, cwd=cwd, check=True, text=True,
                                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        except subprocess.CalledProcessError as exc:
            log = exc.stdout or ""
            print(log, end="", flush=True)
            if index == len(MIRRORS) - 1 or not retryable(log, host):
                raise
            print("Maven dependency fetch failed; next HTTPS Central mirror: "
                  + MIRRORS[index + 1][0], flush=True)
        else:
            if result is not None and result.stdout:
                print(result.stdout, end="", flush=True)
            return
