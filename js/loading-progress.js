const loading = document.querySelector("#loading");
const source = document.querySelector("#loading-assets");
const bar = document.querySelector("#loading-progress");
const estimate = document.querySelector("#loading-estimate");

if (loading && source && bar && estimate) {
  const startedAt = performance.now();
  let previousRatio = 0;
  let previousChangeAt = startedAt;
  let progressRate = 0;
  let timer = 0;

  function parseProgress(text) {
    const byteValues = [
      ...text.matchAll(/([\d.]+)\s*(B|KB|MB|GB)\b/gi),
    ];
    if (byteValues.length >= 2) {
      const bytes = byteValues.slice(0, 2).map((match) => {
        const unit = match[2].toUpperCase();
        const exponent = { B: 0, KB: 1, MB: 2, GB: 3 }[unit];
        return Number(match[1]) * 1024 ** exponent;
      });
      if (bytes[1] > 0) return Math.min(bytes[0] / bytes[1], 1);
    }

    const percent = text.match(/(\d+(?:\.\d+)?)\s*%/);
    if (percent) return Math.min(Number(percent[1]) / 100, 1);

    const fraction = text.match(/(\d+(?:\.\d+)?)\s*(?:\/|of)\s*(\d+(?:\.\d+)?)/i);
    if (!fraction) return null;
    const total = Number(fraction[2]);
    return total > 0 ? Math.min(Number(fraction[1]) / total, 1) : null;
  }

  function formatTime(seconds) {
    const total = Math.ceil(seconds);
    if (!Number.isFinite(total)) return "calculating…";
    if (total < 1) return "less than 1 sec";
    const minutes = Math.floor(total / 60);
    const remainder = total % 60;
    return minutes ? `${minutes}m ${remainder}s` : `${remainder}s`;
  }

  function update() {
    if (loading.classList.contains("hidden")) {
      bar.value = 1;
      estimate.textContent = "Ready";
      observer.disconnect();
      window.clearInterval(timer);
      return;
    }

    const ratio = parseProgress(source.textContent || "");
    if (ratio === null) {
      bar.removeAttribute("value");
      const elapsed = Math.floor((performance.now() - startedAt) / 1000);
      estimate.textContent = elapsed
        ? `Estimated load: calculating… · ${formatTime(elapsed)} elapsed`
        : "Estimated load: calculating…";
      return;
    }

    bar.value = ratio;
    if (ratio > previousRatio) {
      const now = performance.now();
      const observedRate = (ratio - previousRatio) / Math.max((now - previousChangeAt) / 1000, 0.1);
      progressRate = progressRate
        ? progressRate * 0.65 + observedRate * 0.35
        : observedRate;
      previousRatio = ratio;
      previousChangeAt = now;
    }

    estimate.textContent =
      ratio >= 1
        ? "Estimated load: finalizing…"
        : progressRate > 0
          ? `Estimated ready in about ${formatTime((1 - ratio) / progressRate)}`
          : "Estimated load: calculating…";
  }

  const observer = new MutationObserver(update);
  observer.observe(source, { childList: true, characterData: true, subtree: true });
  observer.observe(loading, { attributes: true, attributeFilter: ["class"] });
  timer = window.setInterval(update, 500);
  update();
}
