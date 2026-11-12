import Foundation
import WorkPulseCore

// WorkPulseRelease keygen <private-key-file>
//     Creates an Ed25519 key pair. The private key file (chmod 600) must stay secret and be
//     backed up; the printed public key goes into desktop/update_public_key.txt.
// WorkPulseRelease sign --key <file> --archive <zip> --version <v> --build <n> --url <url> [--notes <text>]
//     Prints the latest.json manifest for the archive.

func fail(_ msg: String) -> Never {
    FileHandle.standardError.write(Data("error: \(msg)\n".utf8))
    exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
func opt(_ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

switch args.first {
case "keygen":
    guard args.count >= 2 else { fail("usage: keygen <private-key-file>") }
    let path = (args[1] as NSString).expandingTildeInPath
    if FileManager.default.fileExists(atPath: path) { fail("\(path) already exists — refusing to overwrite a signing key") }
    let keys = UpdateVerifier.generateKey()
    try? FileManager.default.createDirectory(atPath: (path as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
    FileManager.default.createFile(atPath: path, contents: Data(keys.privateKey.utf8), attributes: [.posixPermissions: 0o600])
    print(keys.publicKey)

case "sign":
    guard let keyPath = opt("--key"), let archivePath = opt("--archive"), let version = opt("--version"),
          let buildStr = opt("--build"), let build = Int(buildStr), let url = opt("--url") else {
        fail("usage: sign --key <file> --archive <zip> --version <v> --build <n> --url <url> [--notes <text>]")
    }
    guard let key = try? String(contentsOfFile: (keyPath as NSString).expandingTildeInPath, encoding: .utf8) else { fail("cannot read key \(keyPath)") }
    guard let archive = FileManager.default.contents(atPath: archivePath) else { fail("cannot read \(archivePath)") }
    do {
        let s = try UpdateVerifier.sign(archive: archive, version: version, build: build, privateKeyBase64: key)
        let manifest = UpdateManifest(version: version, build: build, url: url, sha256: s.sha256, signature: s.signature,
                                      notes: opt("--notes"), publishedAt: ISO.string(Date().timeIntervalSince1970))
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        print(String(data: try enc.encode(manifest), encoding: .utf8)!)
    } catch {
        fail("signing failed: \(error)")
    }

default:
    fail("usage: WorkPulseRelease keygen|sign ...")
}
