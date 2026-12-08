const { createReadStream, statSync } = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

const root = __dirname;
const upstream = "https://bayday.io";
const port = Number(process.env.PORT || 8000);
const contentTypes = new Map([
  [".css", "text/css; charset=utf-8"],
  [".html", "text/html; charset=utf-8"],
  [".ico", "image/x-icon"],
  [".js", "text/javascript; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".png", "image/png"],
  [".svg", "image/svg+xml"],
  [".wasm", "application/wasm"],
  [".webmanifest", "application/manifest+json"],
  [".webp", "image/webp"],
]);

function sendText(response, status, message) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(`${message}\n`);
}

async function proxyRelease(request, response, requestUrl) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendText(response, 405, "Only GET and HEAD are supported for release assets.");
    return;
  }

  const headers = new Headers();
  for (const name of ["accept", "if-modified-since", "if-none-match", "range"]) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }

  try {
    const remote = await fetch(new URL(requestUrl, upstream), {
      method: request.method,
      headers,
    });
    const responseHeaders = new Headers();
    for (const name of [
      "accept-ranges",
      "cache-control",
      "content-length",
      "content-range",
      "content-type",
      "etag",
      "last-modified",
    ]) {
      const value = remote.headers.get(name);
      if (value) responseHeaders.set(name, value);
    }

    response.writeHead(remote.status, Object.fromEntries(responseHeaders));
    if (request.method === "HEAD" || !remote.body) {
      response.end();
      return;
    }
    await pipeline(Readable.fromWeb(remote.body), response);
  } catch (error) {
    console.error(`[dev-server] Release proxy failed for ${requestUrl}:`, error);
    if (response.headersSent) {
      response.destroy(error);
    } else {
      sendText(response, 502, "Could not load the Bayday release asset.");
    }
  }
}

async function serveFile(response, pathname, method) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendText(response, 400, "Invalid URL path.");
    return;
  }

  if (decodedPath.split("/").some((part) => part.startsWith("."))) {
    sendText(response, 404, "Not found.");
    return;
  }

  const file = path.resolve(root, `.${decodedPath === "/" ? "/index.html" : decodedPath}`);
  const relativePath = path.relative(root, file);
  if (relativePath.startsWith(`..${path.sep}`) || relativePath === ".." || path.isAbsolute(relativePath)) {
    sendText(response, 403, "Path is outside the project.");
    return;
  }

  let info;
  try {
    info = statSync(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      sendText(response, 404, "Not found.");
      return;
    }
    throw error;
  }
  if (!info.isFile()) {
    sendText(response, 404, "Not found.");
    return;
  }

  response.writeHead(200, {
    "content-length": info.size,
    "content-type": contentTypes.get(path.extname(file)) || "application/octet-stream",
    "cache-control": "no-cache",
  });
  if (method === "HEAD") {
    response.end();
    return;
  }

  await pipeline(createReadStream(file), response);
}

const server = createServer(async (request, response) => {
  let url;
  try {
    url = new URL(request.url, "http://localhost");
  } catch {
    sendText(response, 400, "Invalid request URL.");
    return;
  }

  try {
    if (url.pathname.startsWith("/releases/")) {
      await proxyRelease(request, response, `${url.pathname}${url.search}`);
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      sendText(response, 405, "Only GET and HEAD are supported.");
      return;
    }
    await serveFile(response, url.pathname, request.method);
  } catch (error) {
    console.error(`[dev-server] Request failed for ${url.pathname}:`, error);
    if (response.headersSent) {
      response.destroy(error);
    } else {
      sendText(response, 500, "Could not serve this request.");
    }
  }
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Bayday dev server listening on http://localhost:${port}`);
});
