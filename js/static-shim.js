const ROOT = new URL("./", import.meta.url);
const originalFetch = globalThis.fetch.bind(globalThis);
const SHARED_MAPS = "/releases/maps/";
const RETRY_DELAYS_MS = [700, 2000];

function mapPath(path) {
  if (path.startsWith("/api/audio/stream/")) {
    return `sa${path.toLowerCase()}${path.endsWith(".m4a") ? "" : ".ogg"}`;
  }
  if (path.startsWith("/api/audio/")) {
    return `sa${path.toLowerCase().replace(/\/+$/, "")}/_`;
  }
  if (path.startsWith("/api/")) return `sa${path}`;
  if (
    path.startsWith("/img/") ||
    path.startsWith("/col/") ||
    path.startsWith("/game/")
  ) {
    return `sa${path.toLowerCase()}`;
  }
  return path.slice(1);
}

globalThis.__staticUrl = (path) => {
  if (
    typeof path === "string" &&
    ((ROOT.pathname !== "/" && path.startsWith(ROOT.pathname)) ||
      path.startsWith(SHARED_MAPS))
  ) {
    return new URL(path, ROOT).href;
  }
  return typeof path === "string"
    ? new URL(mapPath(path), ROOT).href
    : path;
};

async function readFile(path) {
  try {
    const response = await originalFetch(new URL(path, ROOT));
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

async function batch(url) {
  const values = (key) =>
    (url.searchParams.get(key) || "").split(",").filter(Boolean);
  const modelPath = (name) =>
    (
      name.startsWith("@")
        ? `sa/game/${name.slice(1)}`
        : `sa/img/${name}`
    ).toLowerCase();

  const [modelFiles, collisionFiles] = await Promise.all([
    Promise.all(values("m").map((name) => readFile(modelPath(name)))),
    Promise.all(
      values("c").map((name) => readFile(`sa/col/${name.toLowerCase()}`)),
    ),
  ]);

  const parts = [];
  for (const files of [modelFiles, collisionFiles]) {
    parts.push(new Uint32Array([files.length]));
    for (const file of files) {
      parts.push(new Uint32Array([file?.length || 0]));
      if (file) parts.push(file);
    }
  }

  return new Response(new Blob(parts), {
    status: 200,
    headers: { "Content-Type": "application/octet-stream" },
  });
}

function getRootPath(input) {
  const value =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input?.url;
  if (typeof value !== "string") return null;

  const origin = globalThis.location?.origin;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  return origin && value.startsWith(`${origin}/`)
    ? value.slice(origin.length)
    : null;
}

function retryFetch(input, init, fetchRequest) {
  const request =
    typeof Request === "function" && input instanceof Request ? input : null;
  const method = String(
    init?.method || request?.method || "GET",
  ).toUpperCase();
  const signal = init?.signal || request?.signal;

  if (method !== "GET" && method !== "HEAD") return fetchRequest();

  let retryIndex = 0;
  const attempt = () =>
    fetchRequest().catch((error) => {
      if (
        retryIndex >= RETRY_DELAYS_MS.length ||
        !(error instanceof TypeError) ||
        signal?.aborted
      ) {
        throw error;
      }
      const delay = RETRY_DELAYS_MS[retryIndex++];
      return new Promise((resolve) => setTimeout(resolve, delay)).then(attempt);
    });
  return attempt();
}

globalThis.fetch = (input, init) => {
  const path = getRootPath(input);
  if (path === null) return originalFetch(input, init);

  let url;
  try {
    url = new URL(path, "http://local");
  } catch {
    return originalFetch(input, init);
  }

  if (ROOT.pathname !== "/" && url.pathname.startsWith(ROOT.pathname)) {
    const request =
      typeof input === "string" ? new URL(path, ROOT) : input;
    return retryFetch(input, init, () => originalFetch(request, init));
  }
  if (url.pathname.startsWith("/cdn-cgi/")) {
    return originalFetch(input, init);
  }
  if (url.pathname.startsWith(SHARED_MAPS)) {
    const request =
      typeof input === "string" ? new URL(path, ROOT) : input;
    return retryFetch(input, init, () => originalFetch(request, init));
  }
  if (url.pathname === "/batch") return batch(url);

  let target;
  try {
    const localPath = decodeURIComponent(url.pathname);
    target = new URL(
      `${mapPath(localPath)}${
        url.pathname.startsWith("/api/audio/") ? "" : url.search
      }`,
      ROOT,
    );
  } catch {
    return originalFetch(input, init);
  }

  const request =
    typeof input === "string" || input instanceof URL
      ? target
      : new Request(target, input);
  return retryFetch(input, init, () => originalFetch(request, init));
};
