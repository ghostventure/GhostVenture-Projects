import AppKit
import CryptoKit
import SwiftUI

@main
struct GhostSurferInstallManager: App {
    var body: some Scene {
        WindowGroup("Ghost Surfer Setup") {
            InstallManagerView()
                .frame(width: 540, height: 500)
                .preferredColorScheme(.dark)
        }
        .windowResizability(.contentSize)
    }
}

@MainActor
@Observable
final class InstallManager {
    enum Phase: Equatable {
        case ready, downloading, verifying, openingInstaller, finished, failed(String)
    }

    private(set) var phase: Phase = .ready
    private(set) var status = "Ready to install Ghost Surfer."
    private(set) var downloadProgress: Double?
    private(set) var downloadedBytes: Int64 = 0
    private(set) var expectedBytes: Int64?

    private var installTask: Task<Void, Never>?
    private var downloadedPackageVerified = false

    private let packageURL = URL(string: "https://github.com/ghostventure/GhostVenture-Projects/releases/download/v0.2.7/Ghost-Surfer-macOS-0.2.5.pkg")!
    private let expectedSHA256 = "379945fec526ba4cc0dd2352bba8f0fde5dfe95b45c3b82c77a17bbcda5657da"
    var canInstall: Bool {
        if case .ready = phase { return true }
        if case .failed = phase { return true }
        return false
    }
    var canCancelDownload: Bool {
        if case .downloading = phase { return true }
        return false
    }
    var canOpenDownloadedPackage: Bool { downloadedPackageVerified && FileManager.default.fileExists(atPath: packageDestination.path) }

    private var packageDestination: URL {
        FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Ghost-Surfer-macOS-0.2.5.pkg")
    }

    func install() {
        guard ProcessInfo.processInfo.operatingSystemVersion.majorVersion >= 14 else {
            phase = .failed("Ghost Surfer requires macOS 14 or later.")
            status = "This Mac needs a newer version of macOS."
            return
        }
        phase = .downloading
        status = "Downloading the Mac browser installer…"
        downloadProgress = nil
        downloadedBytes = 0
        expectedBytes = nil
        downloadedPackageVerified = false
        installTask = Task {
            do {
                let package = try await downloadPackage()
                phase = .verifying
                status = "Checking the installer package…"
                let digest = SHA256.hash(data: try Data(contentsOf: package)).map { String(format: "%02x", $0) }.joined()
                guard digest == expectedSHA256 else { throw InstallError.checksum }
                try verifyBundledFrameworks(in: package)
                downloadedPackageVerified = true

                // WebKit is provided by macOS. Sparkle is embedded in the app package.
                phase = .openingInstaller
                status = "Package verified. Opening macOS Installer to finish setup…"
                guard NSWorkspace.shared.open(package) else { throw InstallError.openInstaller }
                phase = .finished
                status = "Continue in Installer. It will place Ghost Surfer in Applications and request your password if needed."
            } catch is CancellationError {
                phase = .ready
                status = "Download canceled. You can try again when ready."
            } catch {
                phase = .failed(error.localizedDescription)
                status = error.localizedDescription
            }
            installTask = nil
        }
    }

    func cancelDownload() {
        guard canCancelDownload else { return }
        installTask?.cancel()
    }

    func openDownloadedPackage() {
        guard canOpenDownloadedPackage else { return }
        guard NSWorkspace.shared.open(packageDestination) else {
            status = "macOS could not open the verified package. Open Ghost-Surfer-macOS-0.2.5.pkg from your Downloads folder."
            phase = .failed(status)
            return
        }
        phase = .finished
        status = "Continue in Installer. It will place Ghost Surfer in Applications and request your password if needed."
    }

    func checkForUpdates() {
        let appURL = URL(fileURLWithPath: "/Applications/Ghost Surfer.app")
        guard FileManager.default.fileExists(atPath: appURL.path) else {
            status = "Install Ghost Surfer first. Its built-in updater checks signed releases and installs updates after you opt in."
            return
        }
        guard NSWorkspace.shared.open(appURL) else {
            status = "Open Ghost Surfer from Applications to check for updates."
            return
        }
        status = "Ghost Surfer is open. Sparkle checks signed releases automatically if enabled. For an immediate check, choose Ghost Surfer > Check for Updates…"
    }

    private func downloadPackage() async throws -> URL {
        let delegate = InstallDownloadDelegate { [weak self] written, expected in
            Task { @MainActor [weak self] in
                self?.downloadedBytes = written
                self?.expectedBytes = expected > 0 ? expected : nil
                self?.downloadProgress = expected > 0 ? Double(written) / Double(expected) : nil
            }
        }
        let (temporaryURL, response) = try await URLSession.shared.download(from: packageURL, delegate: delegate)
        guard let response = response as? HTTPURLResponse, (200..<300).contains(response.statusCode) else {
            throw InstallError.download
        }
        let downloads = packageDestination.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: downloads, withIntermediateDirectories: true)
        try? FileManager.default.removeItem(at: packageDestination)
        try FileManager.default.moveItem(at: temporaryURL, to: packageDestination)
        return packageDestination
    }

    private func verifyBundledFrameworks(in package: URL) throws {
        let process = Process()
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/pkgutil")
        process.arguments = ["--payload-files", package.path]
        process.standardOutput = output
        process.standardError = Pipe()
        try process.run()
        let listing = String(decoding: output.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
        process.waitUntilExit()
        guard process.terminationStatus == 0,
              listing.contains("Ghost Surfer.app/Contents/MacOS/Ghost Surfer"),
              listing.contains("Ghost Surfer.app/Contents/Frameworks/Sparkle.framework") else {
            throw InstallError.frameworks
        }
    }

}

private enum InstallError: LocalizedError {
    case checksum, download, frameworks, openInstaller
    var errorDescription: String? {
        switch self {
        case .checksum: "The downloaded package did not pass its integrity check. Try again from the official Ghost Surfer website."
        case .download: "The installer could not be downloaded. Check your internet connection and try again."
        case .frameworks: "The package is missing Ghost Surfer's application or bundled Sparkle framework. It was not opened."
        case .openInstaller: "macOS could not open Installer. The verified package is saved in your Downloads folder; use the button below to open it again."
        }
    }
}

private final class InstallDownloadDelegate: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
    private let onProgress: @Sendable (Int64, Int64) -> Void

    init(onProgress: @escaping @Sendable (Int64, Int64) -> Void) {
        self.onProgress = onProgress
    }

    nonisolated func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        onProgress(totalBytesWritten, totalBytesExpectedToWrite)
    }

    nonisolated func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {}
}

private struct InstallManagerView: View {
    @State private var manager = InstallManager()

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            HStack(spacing: 14) {
                Image(systemName: "sparkles.rectangle.stack.fill")
                    .font(.system(size: 42)).foregroundStyle(Color(red: 0.55, green: 0.9, blue: 0.77))
                VStack(alignment: .leading, spacing: 4) {
                    Text("Ghost Surfer Setup").font(.title2.bold())
                    Text("Mac installation manager").foregroundStyle(.secondary)
                }
            }
            Divider()
            VStack(alignment: .leading, spacing: 12) {
                Label("macOS 14 or later", systemImage: "checkmark.circle.fill")
                Label("Installation manager is Intel-only; Apple silicon may need Rosetta 2", systemImage: "info.circle.fill")
                Label("Installed browser supports Apple silicon and Intel", systemImage: "checkmark.circle.fill")
                Label("WebKit is included with macOS", systemImage: "checkmark.circle.fill")
                Label("Sparkle updater is bundled with Ghost Surfer", systemImage: "checkmark.circle.fill")
            }
            .foregroundStyle(Color(red: 0.55, green: 0.9, blue: 0.77))
            Spacer()
            if case .downloading = manager.phase {
                if let progress = manager.downloadProgress {
                    ProgressView(value: progress)
                    if let total = manager.expectedBytes {
                        Text("Downloaded \(ByteCountFormatter.string(fromByteCount: manager.downloadedBytes, countStyle: .file)) of \(ByteCountFormatter.string(fromByteCount: total, countStyle: .file))")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    ProgressView()
                    Text("Downloading installer…").font(.caption).foregroundStyle(.secondary)
                }
            }
            Text(manager.status).font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            HStack {
                Button("Check for Updates") { manager.checkForUpdates() }
                    .buttonStyle(.bordered).disabled({ if case .downloading = manager.phase { true } else if case .verifying = manager.phase { true } else { false } }())
                if manager.canCancelDownload {
                    Button("Cancel download", role: .cancel) { manager.cancelDownload() }
                        .buttonStyle(.bordered)
                }
                if manager.canOpenDownloadedPackage {
                    Button("Open verified package") { manager.openDownloadedPackage() }
                        .buttonStyle(.bordered)
                }
                Spacer()
                Button(installButtonTitle) { manager.install() }
                    .buttonStyle(.borderedProminent).controlSize(.large).disabled(!manager.canInstall)
            }
        }
        .padding(28)
    }

    private var installButtonTitle: String {
        if case .failed = manager.phase { return "Try again" }
        return manager.canInstall ? "Install Ghost Surfer" : "Working…"
    }
}
