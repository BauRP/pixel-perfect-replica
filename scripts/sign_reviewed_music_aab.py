#!/usr/bin/env python3
"""Explicit local signing of a reviewed music AAB; never publishes or creates keys."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import zipfile
if __package__:
    from .verify_diagnostic_aab import verify, verified_bundle_entries
    from .aab_manifest import verify_aab_version
    from .configure_android_release_version import validate_version
else:
    from verify_diagnostic_aab import verify, verified_bundle_entries
    from aab_manifest import verify_aab_version
    from configure_android_release_version import validate_version

SIGNATURE = re.compile(r"META-INF/[A-Z0-9_-]{1,8}\.(SF|RSA|DSA|EC)")

def payload_hashes(path, signed=False):
    result = {}
    with zipfile.ZipFile(path) as bundle:
        for entry in verified_bundle_entries(bundle):
            upper = entry.filename.upper()
            if SIGNATURE.fullmatch(upper):
                if not signed:
                    raise ValueError("Input AAB is already signed")
                continue
            if entry.is_dir() or upper == "META-INF/MANIFEST.MF":
                continue
            h = hashlib.sha256()
            with bundle.open(entry) as stream:
                for chunk in iter(lambda: stream.read(1024*1024), b""):
                    h.update(chunk)
            result[entry.filename] = h.hexdigest()
    if not result:
        raise ValueError("Empty AAB payload")
    return result

def verify_signed_payload(path, original, fingerprint):
    if payload_hashes(path, signed=True) != original:
        raise ValueError("Signed AAB payload differs from verified unsigned input")
    helper = Path(__file__).with_name("VerifyAabSigner.java")
    subprocess.run(["java", str(helper), str(path), fingerprint], check=True)

def verify_source_sha256(path, expected_sha256):
    if not isinstance(expected_sha256, str) or not re.fullmatch(r"[0-9a-fA-F]{64}", expected_sha256):
        raise ValueError("Explicit verified unsigned AAB SHA-256 is required")
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    if h.hexdigest() != expected_sha256.lower():
        raise ValueError("Unsigned AAB SHA-256 differs from verified build")


def sign(source, output, keystore, alias, fingerprint, expected_version=None, expected_sha256=None):
    fingerprint = fingerprint.lower().replace(":", "")
    if not re.fullmatch(r"[a-f0-9]{64}", fingerprint):
        raise ValueError("A pinned upload certificate SHA-256 is required")
    if not re.fullmatch(r"[A-Za-z0-9_.-]{1,128}", alias) or alias.startswith("-"):
        raise ValueError("Invalid keystore alias")
    if output.exists() or output.is_symlink() or output.suffix != ".aab":
        raise ValueError("Output must be a new .aab file")
    if not source.is_file() or not keystore.is_file():
        raise ValueError("Unsigned bundle and existing keystore are required")
    with tempfile.TemporaryDirectory(prefix="soundworld-sign-", dir=output.parent) as temp:
        unsigned = Path(temp)/"verified-input.aab"
        signed = Path(temp)/"signed.aab"
        shutil.copyfile(source, unsigned)
        # Existing complete inventory, license and Android ELF/YAMNet checks.
        verify(unsigned, require_music=True)
        with zipfile.ZipFile(unsigned) as bundle:
            codec = json.loads(bundle.read("base/assets/offline-music/tokenizer/codec.json"))
        # verify(require_music=True) already binds the descriptor mode to the
        # exact independently reviewed report, manifest and compiled entry.
        # Accept either supported reviewed mode, never a diagnostic descriptor.
        if codec.get("decoderStatus") not in ("verified-original","verified-compatible-v1"):
            raise ValueError("REMI+ decoder has not been verified for release")
        if expected_version is None:
            raise ValueError("Explicit reviewed AAB release version is required")
        expected_version=validate_version(str(expected_version[0]),expected_version[1])
        verify_aab_version(unsigned,expected_version)
        # The operator pins the digest printed for the reviewed CI AAB.
        # Compare the same private copy that will actually be signed.
        verify_source_sha256(unsigned, expected_sha256)
        original = payload_hashes(unsigned)
        if not os.environ.get("SOUNDWORLD_AAB_STOREPASS"):
            raise ValueError("Provide the existing keystore password via environment, not command arguments")
        command = ["jarsigner", "-keystore", str(keystore.resolve()),
                   "-storepass:env", "SOUNDWORLD_AAB_STOREPASS", "-digestalg", "SHA-256"]
        if os.environ.get("SOUNDWORLD_AAB_KEYPASS"):
            command += ["-keypass:env", "SOUNDWORLD_AAB_KEYPASS"]
        command += ["-signedjar", str(signed), str(unsigned), alias]
        subprocess.run(command, check=True)
        verify_signed_payload(signed, original, fingerprint)
        # Atomic no-overwrite publication to a local path only.
        os.link(signed, output)
    print("Signed reviewed AAB saved locally; no store publication performed")

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("source", "output", "keystore"):
        parser.add_argument("--"+name, type=Path, required=True)
    parser.add_argument("--alias", required=True)
    parser.add_argument("--certificate-sha256", required=True)
    parser.add_argument("--version-code", required=True)
    parser.add_argument("--version-name", required=True)
    parser.add_argument("--source-sha256", required=True,
                        help="SHA-256 of the reviewed unsigned AAB from the verified build summary")
    args = parser.parse_args()
    expected=validate_version(args.version_code,args.version_name)
    sign(args.source.resolve(), args.output.absolute(), args.keystore.resolve(),
         args.alias, args.certificate_sha256, expected, args.source_sha256)

if __name__ == "__main__":
    main()
