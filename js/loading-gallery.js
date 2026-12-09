const ARTWORKS = [
  "images/gallery/upscaled/IMG_0084.webp",
  "images/gallery/upscaled/IMG_0085.webp",
  "images/gallery/upscaled/IMG_0086.webp",
  "images/gallery/upscaled/IMG_0087.webp",
  "images/gallery/upscaled/IMG_0088.webp",
  "images/gallery/upscaled/IMG_0089.webp",
  "images/gallery/upscaled/IMG_0090.webp",
  "images/gallery/upscaled/IMG_0091.webp",
  "images/gallery/upscaled/IMG_0092.webp",
  "images/gallery/upscaled/IMG_0093.webp",
  "images/gallery/upscaled/IMG_0094.webp",
  "images/gallery/upscaled/IMG_0095.webp",
  "images/gallery/upscaled/IMG_0096.webp",
];
const DISPLAY_MS = 5000;
const galleries = [];

function loadImage(image, source) {
  const picture = image.querySelector("img");
  if (!picture) {
    return Promise.reject(new Error("Loading-gallery slide is missing its image."));
  }

  return new Promise((resolve, reject) => {
    const cleanup = () => {
      picture.removeEventListener("load", onLoad);
      picture.removeEventListener("error", onError);
    };
    const onLoad = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Could not load loading-screen artwork: ${source}`));
    };

    picture.addEventListener("load", onLoad, { once: true });
    picture.addEventListener("error", onError, { once: true });
    image.style.setProperty("--artwork-image", `url("${source}")`);
    picture.src = source;
    if (picture.complete && picture.naturalWidth > 0) onLoad();
  });
}

export function createLoadingGallery(container) {
  const layers = [...container.querySelectorAll(".gallery-slide")];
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
