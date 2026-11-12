import XCTest
@testable import WorkPulseCore

final class UpdateTests: XCTestCase {
    let archive = Data("pretend this is WorkPulse-1.1.0.zip".utf8)

    func signed(version: String = "1.1.0", build: Int = 5, archive: Data? = nil) throws -> (UpdateManifest, String) {
        let keys = UpdateVerifier.generateKey()
        let s = try UpdateVerifier.sign(archive: archive ?? self.archive, version: version, build: build, privateKeyBase64: keys.privateKey)
        return (UpdateManifest(version: version, build: build, url: "https://x/WorkPulse.zip", sha256: s.sha256, signature: s.signature), keys.publicKey)
    }

    func testValidUpdateVerifies() throws {
        let (m, pub) = try signed()
        XCTAssertNoThrow(try UpdateVerifier.verify(archive: archive, manifest: m, publicKeyBase64: pub, currentBuild: 4))
    }

    func testTamperedArchiveIsRejected() throws {
        let (m, pub) = try signed()
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: Data("evil".utf8), manifest: m, publicKeyBase64: pub, currentBuild: 4)) {
            XCTAssertEqual($0 as? UpdateError, .checksumMismatch)
        }
    }

    func testForgedManifestIsRejected() throws {
        // Attacker hosts their own archive and fixes up the checksum, but cannot sign it.
        let (m, pub) = try signed()
        let evil = Data("evil".utf8)
        var forged = m
        forged.sha256 = UpdateVerifier.sha256Hex(evil)
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: evil, manifest: forged, publicKeyBase64: pub, currentBuild: 4)) {
            XCTAssertEqual($0 as? UpdateError, .badSignature)
        }
    }

    func testSignatureFromAnotherKeyIsRejected() throws {
        let (m, _) = try signed()
        let other = UpdateVerifier.generateKey().publicKey
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: archive, manifest: m, publicKeyBase64: other, currentBuild: 4)) {
            XCTAssertEqual($0 as? UpdateError, .badSignature)
        }
    }

    func testReplayingOldReleaseWithBumpedBuildIsRejected() throws {
        // A genuine old release (build 3) re-advertised as build 99: the signature covers the build number.
        let (old, pub) = try signed(version: "1.0.0", build: 3)
        var replay = old
        replay.build = 99
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: archive, manifest: replay, publicKeyBase64: pub, currentBuild: 4)) {
            XCTAssertEqual($0 as? UpdateError, .badSignature)
        }
    }

    func testOnlyNewerBuildsInstall() throws {
        let (m, pub) = try signed(build: 5)
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: archive, manifest: m, publicKeyBase64: pub, currentBuild: 5)) {
            XCTAssertEqual($0 as? UpdateError, .notNewer)
        }
        XCTAssertTrue(UpdateVerifier.isNewer(m, than: 4))
        XCTAssertFalse(UpdateVerifier.isNewer(m, than: 6))
    }

    func testMissingKeyRefusesToInstall() throws {
        let (m, _) = try signed()
        XCTAssertThrowsError(try UpdateVerifier.verify(archive: archive, manifest: m, publicKeyBase64: nil, currentBuild: 1)) {
            XCTAssertEqual($0 as? UpdateError, .noPublicKey)
        }
    }

    func testManifestDecodes() throws {
        let json = #"{"version":"1.2.0","build":7,"url":"https://h/WorkPulse-1.2.0.zip","sha256":"ab","signature":"cd","notes":"Fixes"}"#
        let m = try JSONDecoder().decode(UpdateManifest.self, from: Data(json.utf8))
        XCTAssertEqual(m.build, 7)
        XCTAssertEqual(m.notes, "Fixes")
    }
}
