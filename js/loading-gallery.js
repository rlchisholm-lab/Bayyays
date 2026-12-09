const ARTWORKS = [
  "images/gallery/IMG_0084.jpeg",
  "images/gallery/IMG_0085.jpeg",
  "images/gallery/IMG_0086.jpeg",
  "images/gallery/IMG_0087.jpeg",
  "images/gallery/IMG_0088.jpeg",
  "images/gallery/IMG_0089.jpeg",
  "images/gallery/IMG_0090.jpeg",
  "images/gallery/IMG_0091.jpeg",
  "images/gallery/IMG_0092.jpeg",
  "images/gallery/IMG_0093.jpeg",
  "images/gallery/IMG_0094.jpeg",
  "images/gallery/IMG_0095.jpeg",
  "images/gallery/IMG_0096.jpeg",
];
const DISPLAY_MS = 5000;
const galleries = [];

function loadImage(image, source) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      image.removeEventListener("load", onLoad);
      image.removeEventListener("error", onError);
    };
    const onLoad = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Could not load loading-screen artwork: ${source}`));
    };

    image.addEventListener("load", onLoad, { once: true });
    image.addEventListener("error", onError, { once: true });
    image.src = source;
    if (image.complete && image.naturalWidth > 0) onLoad();
  });
}

export function createLoadingGallery(container) {
  const layers = [...container.querySelectorAll("img")];
  if (layers.length !== 2) {
    throw new Error("A loading gallery must have exactly two image layers.");
  }

  let activeLayer = 0;
  let artworkIndex = 0;
  let timer = 0;
  let stopped = false;

  async function showInitialArtwork() {
    try {
      await loadImage(layers[activeLayer], ARTWORKS[artworkIndex]);
      if (stopped) return;
      layers[activeLayer].classList.add("is-active");
      scheduleNext();
    } catch (error) {
      console.error("[loading-gallery]", error);
    }
  }

  function scheduleNext() {
    if (!stopped) timer = window.setTimeout(showNextArtwork, DISPLAY_MS);
  }

  async function showNextArtwork() {
    if (stopped) return;
    const nextLayer = 1 - activeLayer;
    const nextIndex = (artworkIndex + 1) % ARTWORKS.length;

    try {
      await loadImage(layers[nextLayer], ARTWORKS[nextIndex]);
    } catch (error) {
      console.error("[loading-gallery]", error);
      artworkIndex = nextIndex;
      scheduleNext();
      return;
    }

    if (stopped) return;
    layers[nextLayer].classList.add("is-active");
    layers[activeLayer].classList.remove("is-active");
    activeLayer = nextLayer;
    artworkIndex = nextIndex;
    scheduleNext();
  }

  void showInitialArtwork();
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout(timer);
      container.classList.add("is-fading-out");
    },
  };
}

for (const container of document.querySelectorAll("[data-loading-gallery]")) {
  const gallery = createLoadingGallery(container);
  galleries.push(gallery);
  const loadingScreen = container.closest("#loading");
  if (loadingScreen) {
    const observer = new MutationObserver(() => {
      if (loadingScreen.classList.contains("hidden")) {
        gallery.stop();
        observer.disconnect();
      }
    });
    observer.observe(loadingScreen, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }
}

export function stopLoadingGalleries() {
  for (const gallery of galleries) gallery.stop();
}
