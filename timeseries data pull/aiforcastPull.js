// exportAiForecast.js
// npm i mongodb
const fs = require("fs");
const { once } = require("events");
const { MongoClient, BSON } = require("mongodb");
const { EJSON } = BSON;

const SOURCE_URI = "mongodb://localhost:27017";
const SOURCE_DB = "paintddt";
const COLLECTION = "aiforcast"; // must match the name in MongoDB exactly (case-sensitive)

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// ---- parse CLI args: --date YYYY-MM-DD --from HH:MM --to HH:MM ----
function getArg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

// default date = today in IST
const nowIST = new Date(Date.now() + IST_OFFSET_MS);
const todayIST = nowIST.toISOString().slice(0, 10);

const dateStr = getArg("date") || todayIST;
const fromStr = getArg("from") || "10:00";
const toStr = getArg("to") || "11:00";

// ---- validate ----
if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
  console.error("Invalid --date, use YYYY-MM-DD (e.g. 2026-08-04)");
  process.exit(1);
}
for (const [name, val] of [["from", fromStr], ["to", toStr]]) {
  if (!/^\d{1,2}:\d{2}$/.test(val)) {
    console.error(`Invalid --${name}, use HH:MM in 24h IST (e.g. 10:00)`);
    process.exit(1);
  }
}

// ---- build UTC range from IST input ----
const [y, m, d] = dateStr.split("-").map(Number);
const [fh, fm] = fromStr.split(":").map(Number);
const [th, tm] = toStr.split(":").map(Number);

// Treat the IST wall-clock time as UTC, then subtract the offset to get the real UTC instant
const start = new Date(Date.UTC(y, m - 1, d, fh, fm, 0) - IST_OFFSET_MS);
const end = new Date(Date.UTC(y, m - 1, d, th, tm, 0) - IST_OFFSET_MS);

if (isNaN(start) || isNaN(end) || start >= end) {
  console.error("Invalid range: --from must be earlier than --to");
  process.exit(1);
}

const tag = (s) => s.replace(":", "");
const OUT_FILE = `${COLLECTION}_${dateStr}_${tag(fromStr)}-${tag(toStr)}IST.ndjson`;

(async () => {
  const client = new MongoClient(SOURCE_URI);
  try {
    await client.connect();
    const db = client.db(SOURCE_DB);

    // a wrong name would silently export 0 docs, so check it first
    const names = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
    if (!names.includes(COLLECTION)) {
      console.error(`Collection "${COLLECTION}" not found. Available: ${names.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    const col = db.collection(COLLECTION);

    const filter = { timestamp: { $gte: start, $lt: end } };
    console.log(`IST range : ${dateStr} ${fromStr} -> ${toStr}`);
    console.log(`UTC range : ${start.toISOString()} -> ${end.toISOString()}`);
    console.log("Docs to export:", await col.countDocuments(filter));

    const out = fs.createWriteStream(OUT_FILE);
    let total = 0;

    for await (const doc of col.find(filter).sort({ timestamp: 1 })) {
      const line = EJSON.stringify(doc, { relaxed: false }) + "\n";
      if (!out.write(line)) await once(out, "drain");
      total++;
    }

    out.end();
    await once(out, "finish");
    console.log(`Done. ${total} docs written to ${OUT_FILE}`);
  } catch (err) {
    console.error("Failed:", err);
  } finally {
    await client.close();
  }
})();


/**
Usage examples: 
# today, 10:00-11:00 IST (default) -> node exportAiForecast.js

# older date, same hour -> node exportAiForecast.js --date 2026-08-04

# older date, custom time range
node exportAiForecast.js --date 2026-08-04 --from 14:30 --to 16:00

# full day
node exportAiForecast.js --date 2026-08-04 --from 00:00 --to 24:00

node exportAiForecast.js --date 2026-11-02 --from 07:30 --to 16:00

-------

node aiforcastPull.js --from 08:45 --to 09:15
node aiforcastPull.js --from 09:15 --to 09:45
node aiforcastPull.js --from 09:45 --to 10:15
node aiforcastPull.js --from 10:15 --to 10:30

*/

// how to restore
// mongoimport --uri "mongodb://localhost:27017" --db paintddt --collection aiforcast --file aiforcast_2026-11-02_1300-1500IST.ndjson