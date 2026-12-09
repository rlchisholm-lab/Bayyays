const release = globalThis.__BAYDAY_CONFIG__?.release;
if (!release) {
  throw new Error("Bayday release configuration is missing.");
}

await import(`/releases/${release}/__startup/entry/src/bank-bootstrap-E5GTSPYT.js`);
