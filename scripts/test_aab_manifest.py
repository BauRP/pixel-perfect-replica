import tempfile
import unittest
import zipfile
from pathlib import Path
from scripts.aab_manifest import ANDROID, PACKAGE, verify_version, verify_aab_version


def v(n):
    out = bytearray()
    while n >= 128:
        out.append((n & 127) | 128)
        n >>= 7
    out.append(n)
    return bytes(out)


def b(n, value):
    if isinstance(value, str):
        value = value.encode()
    return v(n * 8 + 2) + v(len(value)) + value


def attr(ns, name, raw, compiled=None):
    return b(4, b(1, ns) + b(2, name) + b(3, raw) + (b(6, compiled) if compiled is not None else b''))


def manifest(code=42, name='1.2.3', package=PACKAGE, major=None, duplicate=False, raw_code=None, reference=False):
    attrs = attr('', 'package', package) + attr(ANDROID, 'versionCode', str(code) if raw_code is None else raw_code,
        b(7, v(6 * 8) + v(code))) + attr(ANDROID, 'versionName', name,
        b(1, b'') if reference else b(2, b(1, name)))
    if major is not None:
        attrs += attr(ANDROID, 'versionCodeMajor', str(major), b(7, v(6 * 8) + v(major)))
    if duplicate:
        attrs += attr(ANDROID, 'versionName', name)
    return b(1, b(3, 'manifest') + attrs)


class ManifestTests(unittest.TestCase):
    def test_good(self):
        self.assertEqual(verify_version(manifest(), (42, '1.2.3')), (42, '1.2.3'))
    def test_zero_major(self):
        self.assertEqual(verify_version(manifest(major=0), (42, '1.2.3')), (42, '1.2.3'))
    def test_bad_identity(self):
        for data in (manifest(code=43), manifest(name='1.2.4'), manifest(package='other'), manifest(major=1), manifest(duplicate=True), manifest(raw_code='43'), manifest(reference=True), manifest()[:-1], b'\x80'*10):
            with self.subTest(data=data), self.assertRaises(ValueError):
                verify_version(data, (42, '1.2.3'))
    def test_zip(self):
        with tempfile.TemporaryDirectory() as directory:
            p = Path(directory)/'fixture.aab'
            with zipfile.ZipFile(p, 'w') as z:
                z.writestr('base/manifest/AndroidManifest.xml', manifest())
            self.assertEqual(verify_aab_version(p, (42, '1.2.3')), (42, '1.2.3'))
            with zipfile.ZipFile(p, 'w') as z:
                z.writestr('other/manifest/AndroidManifest.xml', manifest())
            with self.assertRaises(ValueError):
                verify_aab_version(p, (42, '1.2.3'))


if __name__ == '__main__':
    unittest.main()
