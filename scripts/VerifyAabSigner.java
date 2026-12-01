import java.io.InputStream;
import java.nio.file.Path;
import java.security.CodeSigner;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.Locale;
import java.util.jar.JarFile;

/** Verifies every payload entry, not merely that a signature block exists. */
public class VerifyAabSigner {
    public static void main(String[] args) throws Exception {
        if (args.length != 2 || !args[1].matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("Expected bundle and pinned SHA-256 certificate fingerprint");
        }
        int count = 0;
        byte[] buffer = new byte[65536];
        try (JarFile jar = new JarFile(Path.of(args[0]).toFile(), true)) {
            var entries = jar.entries();
            while (entries.hasMoreElements()) {
                var entry = entries.nextElement();
                String name = entry.getName().toUpperCase(Locale.ROOT);
                if (entry.isDirectory() || name.equals("META-INF/MANIFEST.MF") ||
                    name.matches("META-INF/[A-Z0-9_-]{1,8}\\.(SF|RSA|DSA|EC)")) continue;
                try (InputStream stream = jar.getInputStream(entry)) {
                    while (stream.read(buffer) != -1) { /* trigger JAR signature validation */ }
                }
                CodeSigner[] signers = entry.getCodeSigners();
                if (signers == null || signers.length != 1) {
                    throw new SecurityException("Expected one signer for " + entry.getName());
                }
                var cert = signers[0].getSignerCertPath().getCertificates().get(0);
                String fingerprint = HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(cert.getEncoded()));
                if (!fingerprint.equals(args[1])) throw new SecurityException("Unexpected signing certificate");
                count++;
            }
        }
        if (count == 0) throw new SecurityException("Empty signed payload");
        System.out.println("Verified signed payload entries: " + count);
    }
}
