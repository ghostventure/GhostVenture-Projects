import AppKit
import Observation
import SwiftUI
import WebKit

struct MacWebBrowserView: NSViewRepresentable {
    @Environment(BrowserStore.self) private var browser
    let tab: BrowserTab
    let downloadCenter: MacDownloadCenter

    func makeCoordinator() -> Coordinator { Coordinator(browser: browser, tab: tab, downloadCenter: downloadCenter) }

    func makeNSView(context: Context) -> WKWebView {
        let view = tab.webView
        view.navigationDelegate = context.coordinator
        view.addObserver(context.coordinator, forKeyPath: #keyPath(WKWebView.estimatedProgress), options: .new, context: nil)
        return view
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {}

    static func dismantleNSView(_ nsView: WKWebView, coordinator: Coordinator) {
        nsView.removeObserver(coordinator, forKeyPath: #keyPath(WKWebView.estimatedProgress))
        nsView.navigationDelegate = nil
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate {
        let browser: BrowserStore
        let tab: BrowserTab
        let downloadCenter: MacDownloadCenter

        init(browser: BrowserStore, tab: BrowserTab, downloadCenter: MacDownloadCenter) {
            self.browser = browser
            self.tab = tab
            self.downloadCenter = downloadCenter
        }

        override func observeValue(forKeyPath keyPath: String?, of object: Any?, change: [NSKeyValueChangeKey: Any]?, context: UnsafeMutableRawPointer?) {
            guard keyPath == #keyPath(WKWebView.estimatedProgress) else { return }
            Task { @MainActor in browser.update(tab) }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            browser.update(tab)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            browser.update(tab)
            browser.recordHistory(tab)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            browser.update(tab)
            browser.lastError = error.localizedDescription
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            browser.update(tab)
            if (error as NSError).code != NSURLErrorCancelled { browser.lastError = error.localizedDescription }
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            if navigationAction.shouldPerformDownload {
                decisionHandler(.download)
                return
            }
            guard let url = navigationAction.request.url,
                  url.scheme?.lowercased() == "http",
                  navigationAction.targetFrame?.isMainFrame != false,
                  var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
                if let url = navigationAction.request.url,
                   navigationAction.targetFrame?.isMainFrame != false,
                   ["http", "https"].contains(url.scheme?.lowercased() ?? "") {
                    webView.pageZoom = CGFloat(browser.zoomLevel(for: url.absoluteString))
                }
                decisionHandler(.allow)
                return
            }
            webView.pageZoom = CGFloat(browser.zoomLevel(for: url.absoluteString))
            components.scheme = "https"
            guard let secureURL = components.url else { decisionHandler(.allow); return }
            decisionHandler(.cancel)
            webView.load(URLRequest(url: secureURL))
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            if !navigationResponse.canShowMIMEType {
                decisionHandler(.download)
            } else {
                decisionHandler(.allow)
            }
        }

        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            downloadCenter.prepare(download, suggestedName: navigationAction.request.url?.lastPathComponent ?? "Download") { [weak browser] message in
                browser?.lastError = message
            }
        }

        func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
            downloadCenter.prepare(download, suggestedName: navigationResponse.response.suggestedFilename ?? "Download") { [weak browser] message in
                browser?.lastError = message
            }
        }
    }
}

@MainActor
@Observable
final class MacDownloadCenter: NSObject, WKDownloadDelegate {
    private(set) var records: [MacDownloadRecord] = []

    @ObservationIgnored private var activeDownloads: [UUID: WKDownload] = [:]
    @ObservationIgnored private var downloadIDs: [ObjectIdentifier: UUID] = [:]
    @ObservationIgnored private var progressObservers: [UUID: NSKeyValueObservation] = [:]
    @ObservationIgnored private var failureHandlers: [UUID: (String) -> Void] = [:]

    func prepare(_ download: WKDownload, suggestedName: String, onFailure: @escaping (String) -> Void) {
        let id = UUID()
        let record = MacDownloadRecord(id: id, name: suggestedName, status: "Preparing…", fileURL: nil, finished: false)
        records.append(record)
        while records.count > 50, let oldestFinished = records.firstIndex(where: \.finished) {
            records.remove(at: oldestFinished)
        }
        activeDownloads[id] = download
        downloadIDs[ObjectIdentifier(download)] = id
        failureHandlers[id] = onFailure
        download.delegate = self
        progressObservers[id] = download.progress.observe(\.fractionCompleted, options: [.initial, .new]) { [weak self] progress, _ in
            let fraction = progress.fractionCompleted
            Task { @MainActor in self?.updateProgress(fraction, for: id) }
        }
    }

    func clearFinished() {
        records.removeAll { $0.finished }
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first ?? FileManager.default.temporaryDirectory
        let rawName = URL(fileURLWithPath: suggestedFilename).lastPathComponent
        let safeName = rawName.isEmpty || rawName == "." ? "Download" : rawName
        var destination = folder.appendingPathComponent(safeName)
        let ext = destination.pathExtension
        let stem = destination.deletingPathExtension().lastPathComponent
        let reservedNames = Set(records.filter { !$0.finished }.compactMap { $0.fileURL?.lastPathComponent })
        var suffix = 2
        while FileManager.default.fileExists(atPath: destination.path) || reservedNames.contains(destination.lastPathComponent) {
            let name = ext.isEmpty ? "\(stem) (\(suffix))" : "\(stem) (\(suffix)).\(ext)"
            destination = folder.appendingPathComponent(name)
            suffix += 1
        }
        if let id = downloadIDs[ObjectIdentifier(download)], let index = records.firstIndex(where: { $0.id == id }) {
            records[index].name = destination.lastPathComponent
            records[index].status = "Downloading"
            records[index].fileURL = destination
        }
        completionHandler(destination)
    }

    func downloadDidFinish(_ download: WKDownload) {
        finish(download, status: "Finished")
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let message = error.localizedDescription
        let id = downloadIDs[ObjectIdentifier(download)]
        let failureHandler = id.flatMap { failureHandlers[$0] }
        finish(download, status: "Failed")
        failureHandler?("Download failed: \(message)")
    }

    private func updateProgress(_ fraction: Double, for id: UUID) {
        guard let index = records.firstIndex(where: { $0.id == id }), !records[index].finished else { return }
        let bounded = min(max(fraction, 0), 1)
        // Publish at most one UI update per percentage point instead of every network chunk.
        guard Int(records[index].progress * 100) != Int(bounded * 100) else { return }
        records[index].progress = bounded
        records[index].status = "Downloading"
    }

    private func finish(_ download: WKDownload, status: String) {
        let objectID = ObjectIdentifier(download)
        guard let id = downloadIDs.removeValue(forKey: objectID),
              let index = records.firstIndex(where: { $0.id == id }) else { return }
        records[index].status = status
        records[index].finished = true
        if status == "Finished" { records[index].progress = 1 }
        progressObservers.removeValue(forKey: id)?.invalidate()
        failureHandlers.removeValue(forKey: id)
        activeDownloads.removeValue(forKey: id)
    }
}
