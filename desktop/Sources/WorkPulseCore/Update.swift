import CryptoKit
import Foundation

/// Published at <server>/downloads/latest.json by `desktop/scripts/release.sh`.
public struct UpdateManifest: Codable, Equatable, Sendable {
    public var version: String
    public var build: Int
    public var url: String
    public var sha256: String
    /// Base64 Ed25519 signature over `UpdateVerifier.message(...)`.
    public var signature: String
    public var notes: String?
    public var publishedAt: String?

    public init(version: String, build: Int, url: String, sha256: String, signature: String, notes: String? = nil, publishedAt: String? = nil) {
        self.version = version; self.build = build; self.url = url; self.sha256 = sha256
        self.signature = signature; self.notes = notes; self.publishedAt = publishedAt
    }
}

public enum UpdateError: Error, LocalizedError, Equatable {
    case noPublicKey
    case checksumMismatch
    case badSignature
    case notNewer
    case invalidBundle(String)

    public var errorDescription: String? {
        switch self {
        case .noPublicKey: return "This build has no update key, so updates cannot be verified."
        case .checksumMismatch: return "The downloaded update is corrupted (checksum mismatch)."
        case .badSignature: return "The update's signature is invalid — it was not published by WorkPulse."
        case .notNewer: return "The update is not newer than the installed version."
        case .invalidBundle(let why): return "The update package is invalid: \(why)"
        }
    }
}

/// Verifies update archives: SHA-256 of the archive plus an Ed25519 signature that also covers the
/// version and build number, so an attacker can neither swap the file nor replay an older release.
public enum UpdateVerifier {
    public static func message(sha256Hex: String, build: Int, version: String) -> Data {
        Data("workpulse-update|\(build)|\(version)|\(sha256Hex.lowercased())".utf8)
    }

    public static func sha256Hex(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    public static func isNewer(_ manifest: UpdateManifest, than currentBuild: Int) -> Bool {
        manifest.build > currentBuild
    }

    public static func verify(archive: Data, manifest: UpdateManifest, publicKeyBase64: String?, currentBuild: Int) throws {
        guard let keyB64 = publicKeyBase64, let keyData = Data(base64Encoded: keyB64),
              let key = try? Curve25519.Signing.PublicKey(rawRepresentation: keyData) else { throw UpdateError.noPublicKey }
        guard isNewer(manifest, than: currentBuild) else { throw UpdateError.notNewer }
        let digest = sha256Hex(archive)
        guard digest == manifest.sha256.lowercased() else { throw UpdateError.checksumMismatch }
        guard let sig = Data(base64Encoded: manifest.signature),
              key.isValidSignature(sig, for: message(sha256Hex: digest, build: manifest.build, version: manifest.version))
        else { throw UpdateError.badSignature }
    }

    // MARK: Release tooling

    public static func generateKey() -> (privateKey: String, publicKey: String) {
        let key = Curve25519.Signing.PrivateKey()
        return (key.rawRepresentation.base64EncodedString(), key.publicKey.rawRepresentation.base64EncodedString())
    }

    public static func sign(archive: Data, version: String, build: Int, privateKeyBase64: String) throws -> (sha256: String, signature: String) {
        guard let raw = Data(base64Encoded: privateKeyBase64.trimmingCharacters(in: .whitespacesAndNewlines)) else {
            throw UpdateError.noPublicKey
        }
        let key = try Curve25519.Signing.PrivateKey(rawRepresentation: raw)
        let digest = sha256Hex(archive)
        let sig = try key.signature(for: message(sha256Hex: digest, build: build, version: version))
        return (digest, sig.base64EncodedString())
    }
}
