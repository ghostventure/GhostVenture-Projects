(() => {
  "use strict";

  const chooser = document.getElementById("recommended-download");
  const status = document.getElementById("download-route-status");
  if (!chooser || !status) return;

  const validSha256 = (value) => /^[a-f0-9]{64}$/i.test(value || "");

  async function managerPackageState(managerPackage) {
    if (!managerPackage || managerPackage.status !== "ready") {
      return "not-published";
    }
    if (!validSha256(managerPackage.sha256)) return "catalog-error";
    try {
      const url = new URL(managerPackage.url, document.baseURI);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/downloads/managers/")) return "catalog-error";
      const response = await fetch(url.href, { method: "HEAD", cache: "no-store" });
      const length = Number(response.headers.get("Content-Length") || 0);
      return response.ok && (!length || length > 0) ? "available" : "temporarily-unavailable";
    } catch (_error) {
      return "temporarily-unavailable";
    }
  }

  function latestRelease(platformInfo) {
    const releases = [...(platformInfo?.releases || [])];
    releases.sort((left, right) => {
      const a = String(left.version || "0").split(".").map((part) => Number.parseInt(part, 10) || 0);
      const b = String(right.version || "0").split(".").map((part) => Number.parseInt(part, 10) || 0);
      for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
        const difference = (a[index] || 0) - (b[index] || 0);
        if (difference) return difference;
      }
      return 0;
    });
    return releases.at(-1) || null;
  }

  function setLinkState(link, href, label, available) {
    link.href = href;
    link.textContent = label;
    link.toggleAttribute("aria-disabled", !available);
    link.classList.toggle("manager-unavailable", !available);
  }

  async function detectSystem() {
    const userAgent = navigator.userAgent || "";
    const platform = navigator.userAgentData?.platform || navigator.platform || userAgent;
    let architecture = "";

    if (navigator.userAgentData?.getHighEntropyValues) {
      try {
        const hints = await navigator.userAgentData.getHighEntropyValues(["architecture", "bitness"]);
        const hintedArchitecture = (hints.architecture || "").toLowerCase();
        if (hintedArchitecture.includes("arm")) architecture = "arm64";
        else if (hintedArchitecture === "x86" && (hints.bitness === "64" || /Win64|x64|WOW64/i.test(userAgent))) architecture = "x86_64";
        else if (hintedArchitecture === "x86") architecture = "x86";
      } catch (_error) {
        // Fall back to the user-agent platform tokens where high-entropy hints are unavailable.
      }
    }

    // iPadOS can report itself as a Mac when requesting desktop websites.
    if (/iPad|iPhone|iPod/i.test(userAgent) || (/Mac/i.test(platform) && navigator.maxTouchPoints > 1)) {
      return { platform: null, architecture: "" };
    }
    if (/Android/i.test(userAgent)) return { platform: null, architecture: "" };
    if (/Windows/i.test(platform)) {
      if (!architecture) architecture = /Win64|x64|WOW64/i.test(userAgent) ? "x86_64" : "";
      return { platform: "windows", architecture };
    }
    if (/Mac/i.test(platform)) return { platform: "macos", architecture: "universal" };
    if (/Linux|X11/i.test(platform)) {
      if (!architecture) {
        if (/aarch64|arm64/i.test(userAgent)) architecture = "arm64";
        else if (/x86_64|amd64/i.test(userAgent)) architecture = "x86_64";
      }
      return { platform: "linux", architecture };
    }
    return { platform: null, architecture: "" };
  }

  async function configure() {
    let manifest;
    try {
      const response = await fetch("downloads/installer-manifest.json", { cache: "no-cache" });
      if (!response.ok) throw new Error(`Manifest request failed (${response.status})`);
      manifest = await response.json();
    } catch (_error) {
      status.textContent = "Device detection is unavailable right now. Choose a platform below to find its installation manager.";
      for (const label of document.querySelectorAll("[data-release-version]")) {
        label.textContent = "Release catalog temporarily unavailable";
      }
      for (const link of document.querySelectorAll(".platform-download[data-manager-platform]")) {
        const displayName = { windows: "Windows", linux: "Linux", macos: "Mac" }[link.dataset.managerPlatform] || "Platform";
        setLinkState(link, "#download", `${displayName} manager temporarily unavailable`, false);
      }
      return;
    }

    const target = await detectSystem();
    for (const label of document.querySelectorAll("[data-release-version]")) {
      const platformInfo = manifest.platforms?.[label.dataset.releaseVersion];
      const release = latestRelease(platformInfo);
      label.textContent = release
        ? `Current ${platformInfo.displayName} catalog · Version ${release.version}`
        : `${platformInfo?.displayName || "Platform"} release version unavailable`;
    }
    const platformLinks = [...document.querySelectorAll(".platform-download[data-manager-platform]")];
    await Promise.all(platformLinks.map(async (link) => {
      const linkPlatform = link.dataset.managerPlatform;
      const linkInfo = manifest.platforms?.[linkPlatform];
      const managers = linkInfo?.managerPackages || {};
      const desiredArchitecture = linkPlatform === target.platform
        ? target.architecture
        : (managers.universal ? "universal" : "x86_64");
      const readyManager = managers[desiredArchitecture]
        ? [desiredArchitecture, managers[desiredArchitecture]]
        : Object.entries(managers).find(([, item]) => item.architectures?.includes(desiredArchitecture));
      const state = readyManager ? await managerPackageState(readyManager[1]) : "not-published";
      if (state !== "available") {
        const label = state === "temporarily-unavailable"
          ? `Try ${linkInfo?.displayName || "Platform"} manager download`
          : state === "catalog-error"
            ? `${linkInfo?.displayName || "Platform"} manager catalog needs correction`
            : readyManager
              ? `${linkInfo?.displayName || "Platform"} manager not published`
              : `No ${linkInfo?.displayName || "platform"} manager for this architecture`;
        if (state === "temporarily-unavailable" && readyManager) {
          setLinkState(link, new URL(readyManager[1].url, document.baseURI).href, label, true);
        } else {
          setLinkState(link, "#download", label, false);
        }
      } else {
        const [architecture, managerPackage] = readyManager;
        setLinkState(
          link,
          new URL(managerPackage.url, document.baseURI).href,
          `Download ${linkInfo.displayName} Manager${architecture === "universal" ? "" : ` (${architecture})`}`,
          true,
        );
      }
    }));

    const platform = target.platform;
    const platformInfo = platform && manifest.platforms?.[platform];
    const managers = platformInfo?.managerPackages || {};
    const manager = managers[target.architecture] || Object.values(managers).find((item) => item.architectures?.includes(target.architecture));
    if (!platformInfo) {
      chooser.textContent = "Choose an installation manager";
      chooser.href = "#download";
      chooser.removeAttribute("aria-disabled");
      status.textContent = "The site could not identify a supported desktop platform. Choose Windows, Linux, or Mac below.";
      return;
    }
    if (!manager) {
      chooser.textContent = `No ${platformInfo.displayName} manager for this device`;
      chooser.href = "#download";
      chooser.setAttribute("aria-disabled", "true");
      status.textContent = target.architecture
        ? `No ${platformInfo.displayName} installation manager is published for ${target.architecture}.`
        : `The ${platformInfo.displayName} architecture could not be identified, so the site cannot safely choose a manager.`;
      return;
    }

    const managerState = await managerPackageState(manager);
    const managerReady = managerState === "available";
    const managerUrl = managerReady ? new URL(manager.url, document.baseURI).href : "#download";
    const managerLabel = managerReady
      ? `Download ${platformInfo.displayName} Manager`
      : managerState === "temporarily-unavailable"
        ? `${platformInfo.displayName} Manager temporarily unavailable`
        : managerState === "catalog-error"
          ? `${platformInfo.displayName} Manager catalog needs correction`
          : `${platformInfo.displayName} Manager not published`;
    const canTryDirectManagerDownload = managerState === "temporarily-unavailable";
    const downloadUrl = managerReady || canTryDirectManagerDownload ? new URL(manager.url, document.baseURI).href : "#download";
    const downloadLabel = canTryDirectManagerDownload
      ? `Try ${platformInfo.displayName} Manager download`
      : managerLabel;
    setLinkState(chooser, downloadUrl, downloadLabel, managerReady || canTryDirectManagerDownload);
    chooser.dataset.platform = platform;
    status.textContent = managerReady
      ? `Detected ${platformInfo.displayName} (${target.architecture}). Download and open its manager; it checks this system, verifies the package, and installs the newest compatible browser version.`
      : managerState === "temporarily-unavailable"
        ? `Detected ${platformInfo.displayName} (${target.architecture}). The site could not confirm the manager file with a quick availability check. You can still try the download; the manager verifies the browser package before installation.`
        : managerState === "catalog-error"
          ? `Detected ${platformInfo.displayName} (${target.architecture}), but the manager catalog entry needs correction before this download can be offered.`
          : `Detected ${platformInfo.displayName} (${target.architecture}). Its installation manager is not published for this device yet.`;

    document.querySelectorAll(".download-card[data-platform]").forEach((card) => {
      card.classList.toggle("recommended-platform", card.dataset.platform === platform);
    });
  }

  configure();
})();
