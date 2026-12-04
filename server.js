const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "passes.json");
const PUBLIC_DIR = path.join(__dirname, "public");

app.use(cors());
app.use(express.json());

app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "buspass.html"));
});

// --- Date & Domain Helpers ---
function isValidIsoDate(str) {
  return typeof str === "string" && /^\d{4}-\d{2}-\d{2}$/.test(str) && !Number.isNaN(Date.parse(str + "T00:00:00Z"));
}

function addMonthsIso(isoDate, months) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1 + months, d));
  return dt.toISOString().slice(0, 10);
}

function addYearsIso(isoDate, years) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y + years, m - 1, d));
  return dt.toISOString().slice(0, 10);
}

function addDaysIso(isoDate, days) {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function calculateEndDate(validFrom, passType) {
  switch (passType) {
    case "Semester":
      return addMonthsIso(validFrom, 6);
    case "Annual":
      return addYearsIso(validFrom, 1);
    case "Monthly":
    default:
      return addMonthsIso(validFrom, 1);
  }
}

function getStatusOn(pass, dateStr) {
  const active = dateStr >= pass.validFrom && dateStr <= pass.validTo;
  return active ? "ACTIVE" : "EXPIRED";
}

function buildQrPayload(pass, referenceDate) {
  const status = getStatusOn(pass, referenceDate);
  return (
    `PASS:${pass.passId}` +
    `|ID:${pass.studentId}` +
    `|NAME:${pass.studentName}` +
    `|ROUTE:${pass.route}` +
    `|TYPE:${pass.passType}` +
    `|EXP:${pass.validTo}` +
    `|STATUS:${status}`
  );
}

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

// --- Storage Layer ---
function seedDefaultDb() {
  const today = todayIso();
  return {
    passCounter: 1006,
    students: [
      { studentId: "STU-101", name: "Aarav Sharma" },
      { studentId: "STU-102", name: "Diya Reddy" },
      { studentId: "STU-103", name: "Rohan Verma" },
      { studentId: "STU-104", name: "Ananya Nair" },
      { studentId: "STU-105", name: "Karthik Rao" },
    ],
    passes: [
      {
        passId: "BP-1001",
        studentId: "STU-101",
        studentName: "Aarav Sharma",
        route: "Route 01 - Miyapur to Campus",
        passType: "Monthly",
        validFrom: addDaysIso(today, -10),
        validTo: addDaysIso(today, 20),
      },
      {
        passId: "BP-1002",
        studentId: "STU-102",
        studentName: "Diya Reddy",
        route: "Route 03 - Secunderabad to Campus",
        passType: "Semester",
        validFrom: addMonthsIso(today, -2),
        validTo: addMonthsIso(today, 4),
      },
      {
        passId: "BP-1003",
        studentId: "STU-103",
        studentName: "Rohan Verma",
        route: "Route 02 - Kukatpally to Campus",
        passType: "Monthly",
        validFrom: addDaysIso(today, -45),
        validTo: addDaysIso(today, -15),
      },
      {
        passId: "BP-1004",
        studentId: "STU-104",
        studentName: "Ananya Nair",
        route: "Route 05 - Gachibowli to Campus",
        passType: "Annual",
        validFrom: addMonthsIso(today, -1),
        validTo: addMonthsIso(today, 11),
      },
      {
        passId: "BP-1005",
        studentId: "STU-105",
        studentName: "Karthik Rao",
        route: "Route 04 - Uppal to Campus",
        passType: "Monthly",
        validFrom: addDaysIso(today, -35),
        validTo: addDaysIso(today, -5),
      },
    ],
  };
}

function loadDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = seedDefaultDb();
    saveDb(initial);
    return initial;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
}

function saveDb(db) {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function enrichPass(pass, referenceDate) {
  const status = getStatusOn(pass, referenceDate);
  return {
    ...pass,
    status,
    valid: status === "ACTIVE",
    referenceDate,
    qrPayload: buildQrPayload(pass, referenceDate),
  };
}

// --- REST Endpoints ---

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "CampusTransit API", date: todayIso() });
});

// KPI summary on a given date
app.get("/api/summary", (req, res) => {
  const refDate = isValidIsoDate(req.query.date) ? req.query.date : todayIso();
  const db = loadDb();

  let activePasses = 0;
  let expiredPasses = 0;
  for (const p of db.passes) {
    if (getStatusOn(p, refDate) === "ACTIVE") activePasses++;
    else expiredPasses++;
  }

  res.json({
    referenceDate: refDate,
    totalStudents: db.students.length,
    totalPasses: db.passes.length,
    activePasses,
    expiredPasses,
  });
});

// List & search passes
app.get("/api/passes", (req, res) => {
  const refDate = isValidIsoDate(req.query.date) ? req.query.date : todayIso();
  const q = (req.query.search || "").trim().toLowerCase();
  const db = loadDb();

  const filtered = db.passes
    .filter((p) => {
      if (!q) return true;
      return (
        p.passId.toLowerCase().includes(q) ||
        p.studentId.toLowerCase().includes(q) ||
        p.studentName.toLowerCase().includes(q) ||
        p.route.toLowerCase().includes(q) ||
        p.passType.toLowerCase().includes(q)
      );
    })
    .map((p) => enrichPass(p, refDate));

  res.json({ referenceDate: refDate, count: filtered.length, passes: filtered });
});

// Get single pass
app.get("/api/passes/:passId", (req, res) => {
  const refDate = isValidIsoDate(req.query.date) ? req.query.date : todayIso();
  const db = loadDb();
  const pass = db.passes.find((p) => p.passId.toLowerCase() === req.params.passId.toLowerCase());

  if (!pass) {
    return res.status(404).json({ error: "Pass not found" });
  }
  res.json(enrichPass(pass, refDate));
});

// Validate pass on a specific date
app.get("/api/passes/:passId/validate", (req, res) => {
  const checkDate = req.query.date || todayIso();
  if (!isValidIsoDate(checkDate)) {
    return res.status(400).json({ error: "Invalid date format. Use YYYY-MM-DD." });
  }

  const db = loadDb();
  const pass = db.passes.find((p) => p.passId.toLowerCase() === req.params.passId.toLowerCase());
  if (!pass) {
    return res.status(404).json({ error: "Pass not found" });
  }

  const enriched = enrichPass(pass, checkDate);
  res.json({
    passId: pass.passId,
    checkDate,
    valid: enriched.valid,
    status: enriched.status,
    validFrom: pass.validFrom,
    validTo: pass.validTo,
    qrPayload: enriched.qrPayload,
  });
});

// Issue a new pass
app.post("/api/passes", (req, res) => {
  const { studentId, studentName, route, passType = "Monthly", validFrom } = req.body || {};

  if (!studentId || !String(studentId).trim() || !studentName || !String(studentName).trim()) {
    return res.status(400).json({ error: "studentId and studentName are required." });
  }
  if (!route || !String(route).trim()) {
    return res.status(400).json({ error: "route is required." });
  }

  const start = validFrom || todayIso();
  if (!isValidIsoDate(start)) {
    return res.status(400).json({ error: "validFrom must be a valid YYYY-MM-DD date." });
  }

  const normalizedType = ["Monthly", "Semester", "Annual"].includes(passType) ? passType : "Monthly";
  const validTo = calculateEndDate(start, normalizedType);

  const db = loadDb();
  const cleanId = String(studentId).trim();
  const cleanName = String(studentName).trim();

  const existingStudent = db.students.find((s) => s.studentId.toLowerCase() === cleanId.toLowerCase());
  if (existingStudent) {
    existingStudent.name = cleanName;
  } else {
    db.students.push({ studentId: cleanId, name: cleanName });
  }

  const passId = `BP-${db.passCounter++}`;
  const newPass = {
    passId,
    studentId: existingStudent ? existingStudent.studentId : cleanId,
    studentName: cleanName,
    route: String(route).trim(),
    passType: normalizedType,
    validFrom: start,
    validTo,
  };

  db.passes.push(newPass);
  saveDb(db);

  res.status(201).json(enrichPass(newPass, todayIso()));
});

// Renew an existing pass
app.post("/api/passes/:passId/renew", (req, res) => {
  const { passType, referenceDate } = req.body || {};
  const today = isValidIsoDate(referenceDate) ? referenceDate : todayIso();

  const db = loadDb();
  const pass = db.passes.find((p) => p.passId.toLowerCase() === req.params.passId.toLowerCase());
  if (!pass) {
    return res.status(404).json({ error: "Pass not found" });
  }

  const normalizedType = ["Monthly", "Semester", "Annual"].includes(passType) ? passType : pass.passType;
  const newStart = pass.validTo > today ? addDaysIso(pass.validTo, 1) : today;
  const newEnd = calculateEndDate(newStart, normalizedType);

  pass.passType = normalizedType;
  pass.validFrom = newStart;
  pass.validTo = newEnd;

  saveDb(db);
  res.json(enrichPass(pass, today));
});

// Delete a pass
app.delete("/api/passes/:passId", (req, res) => {
  const db = loadDb();
  const idx = db.passes.findIndex((p) => p.passId.toLowerCase() === req.params.passId.toLowerCase());
  if (idx === -1) {
    return res.status(404).json({ error: "Pass not found" });
  }
  const [removed] = db.passes.splice(idx, 1);
  saveDb(db);
  res.json({ deleted: true, passId: removed.passId });
});

app.listen(PORT, () => {
  console.log(`CampusTransit backend running at http://localhost:${PORT}`);
});