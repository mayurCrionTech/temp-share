
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");

const { mongoDbConfig } = require("../src/configs");

const monuri = "mongodb://appadmindtd:4BhJJq4TH%2F%2AYinZk%21EkQ@sascpche0159.che.dc.tbintra.net:12001/paintddt?authSource=admin"

const VehicleStageOccurrence = require(
  "../src/models/mongoDB/analyticsManagement/vehicleStageOccurrence_model"
);

const analyticsReportManager = require(
  "../src/managers/internalManagers/analyticsManagement/analyticsReport.manager"
);

// Usage:
// node scripts/generateFullDayCorrelationReport.js 2026-12-15

const REPORT_DATE = process.argv[2];

const TIMEZONE = "+05:30";

function validateDate(date) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error(
      "Please provide date in YYYY-MM-DD format.\n" +
      "Example: node scripts/generateFullDayCorrelationReport.js 2026-12-15"
    );
  }

  const parsed = new Date(`${date}T00:00:00${TIMEZONE}`);

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toLocaleDateString("en-CA", {
      timeZone: "Asia/Kolkata"
    }) !== date
  ) {
    throw new Error("Invalid date provided.");
  }

  return {
    from: parsed,
    to: new Date(`${date}T23:59:59.999${TIMEZONE}`)
  };
}

function parseCsv(csv) {
  const records = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < csv.length; i++) {
    const char = csv[i];

    if (inQuotes) {
      if (char === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n") {
      row.push(field.replace(/\r$/, ""));
      records.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field.length || row.length) {
    row.push(field.replace(/\r$/, ""));
    records.push(row);
  }

  return records;
}

function csvEscape(value) {
  const text =
    value === null || value === undefined ? "" : String(value);

  return /[",\r\n]/.test(text)
    ? `"${text.replace(/"/g, '""')}"`
    : text;
}

function rowsToCsv(rows) {
  return rows
    .map(row => row.map(csvEscape).join(","))
    .join("\r\n");
}

async function main() {
  let connected = false;

  try {
    const { from, to } = validateDate(REPORT_DATE);

  

    await mongoose.connect(monuri, {
      maxPoolSize: 10,
      serverSelectionTimeoutMS: 30000
    });

    connected = true;

    console.log("\n==================================");
    console.log(" FULL-DAY CORRELATION REPORT");
    console.log("==================================");
    console.log(`Date: ${REPORT_DATE}`);
    console.log("Timezone: Asia/Kolkata (IST)");
    console.log(`From: ${from.toISOString()}`);
    console.log(`To: ${to.toISOString()}`);
    console.log("==================================\n");

    const cabinNumbers = await VehicleStageOccurrence.distinct(
      "cabinNumber",
      {
        entryTime: {
          $gte: from,
          $lte: to
        }
      }
    );

    const cabins = cabinNumbers
      .filter(value =>
        value !== null &&
        value !== undefined &&
        String(value).trim() !== ""
      )
      .map(String);

    if (!cabins.length) {
      console.log("No cabins found for the selected date.");
      return;
    }

    console.log(`Total cabins found: ${cabins.length}`);

    let reportHeader = null;
    const dataRows = [];

    for (let i = 0; i < cabins.length; i++) {
      const cabinNumber = cabins[i];

      const csv =
        await analyticsReportManager.generateCorrelationCsvReport({
          searchBy: "cabin",
          value: cabinNumber,
          from,
          to
        });

      if (!csv) {
        continue;
      }

      const records = parseCsv(csv);

      const headerIndex = records.findIndex(
        record => record[0] === "Cabin Number"
      );

      if (headerIndex === -1) {
        console.warn(`Invalid CSV for cabin: ${cabinNumber}`);
        continue;
      }

      if (!reportHeader) {
        reportHeader = records[headerIndex];
      }

      for (const record of records.slice(headerIndex + 1)) {
        if (record.some(cell => String(cell).trim() !== "")) {
          dataRows.push(record);
        }
      }

      if ((i + 1) % 25 === 0 || i + 1 === cabins.length) {
        console.log(`Progress: ${i + 1}/${cabins.length}`);
      }
    }

    if (!reportHeader || !dataRows.length) {
      console.log("No correlation records found.");
      return;
    }

    const outputPath = path.join(
      __dirname,
      `correlation-report-full-day-${REPORT_DATE}.csv`
    );

    const outputRows = [
      ["Full-Day Historical Correlation Report"],
      ["Report Date (IST)", REPORT_DATE],
      ["Total Cabins", cabins.length],
      ["Total Correlation Records", dataRows.length],
      [],
      reportHeader,
      ...dataRows
    ];

    fs.writeFileSync(
      outputPath,
      "\uFEFF" + rowsToCsv(outputRows),
      "utf8"
    );

    console.log("\n==================================");
    console.log(" REPORT GENERATED SUCCESSFULLY");
    console.log("==================================");
    console.log(`File: ${outputPath}`);
    console.log(`Cabins: ${cabins.length}`);
    console.log(`Records: ${dataRows.length}`);
    console.log("==================================\n");

  } catch (error) {
    console.error("\nReport generation failed:", error.message);
    process.exitCode = 1;

  } finally {
    if (connected) {
      await mongoose.disconnect();
      console.log("MongoDB disconnected.");
    }
  }
}

main();


// node scripts/generateFullDayCorrelationReport.js 2026-12-15